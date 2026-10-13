// Hidden terminal prompt for secrets and acknowledgements. It reads raw key
// presses from an interactive terminal only, never echoes a masked value, and
// always restores the terminal. Piped input is refused before anything is read,
// so another program cannot type on the user's behalf.
import { StringDecoder } from 'node:string_decoder';
import { AdapterError } from '../errors.js';

const ESC = '\u001b';
const CTRL_C = '\u0003';
const CTRL_D = '\u0004';
const BACKSPACE = new Set(['\u007f', '\b']);
const ENTER = new Set(['\r', '\n']);

/** True for C0 and C1 control characters and DEL. */
function isControl(ch) {
  const cp = ch.codePointAt(0);
  return cp < 0x20 || (cp >= 0x7f && cp <= 0x9f);
}

/**
 * Read one value from a raw-mode terminal.
 * - One '*' per accepted character when masked (the character itself when not).
 * - Backspace deletes; an empty Enter is ignored; Ctrl-C, or Ctrl-D on empty input, cancels.
 * - ESC [ … sequences ending in a byte from @ to ~ are dropped (arrow keys, bracketed-paste
 *   markers); line breaks inside a bracketed paste are dropped; other control characters are dropped.
 * @param {{ input?: any, output?: { write(text: string): unknown }, prompt?: string, mask?: boolean }} [options]
 * @returns {Promise<string>} the value, trimmed
 */
export async function readValue({ input = process.stdin, output = process.stdout, prompt = '', mask = true } = {}) {
  if (!input || input.isTTY !== true || typeof input.setRawMode !== 'function') {
    throw new AdapterError({
      code: 'not_a_terminal', area: 'prompt', problem: 'standard input is not an interactive terminal',
      hint: 'Run the command yourself in a terminal window; values cannot be piped in or typed by another program.',
    });
  }
  input.setRawMode(true);
  try {
    output.write(prompt);
    const value = await collect(input, output, mask);
    output.write('\n');
    return value.trim();
  } finally {
    input.setRawMode(false);
    input.pause();
  }
}

/** readValue without the mask, for phrases and regions. */
export function readLine(options = {}) {
  return readValue({ ...options, mask: false });
}

function collect(input, output, mask) {
  return new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    let value = '';
    let state = 'text'; // text | esc | csi | ss3
    let csi = '';
    let pasting = false;
    let finished = false;

    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      input.removeListener('data', onData);
      input.removeListener('end', onEnd);
      input.removeListener('error', onError);
      if (error) reject(error); else resolve(result);
    };
    const cancelled = (problem) => new AdapterError({ code: 'cancelled', area: 'prompt', problem, hint: 'Run the command again when ready.' });

    const accept = (ch) => {
      value += ch;
      output.write(mask ? '*' : ch);
    };

    const onChar = (ch) => {
      if (state === 'esc') {
        if (ch === '[') { state = 'csi'; csi = ''; return; }
        if (ch === 'O') { state = 'ss3'; return; }
        state = 'text';
        if (ch === ESC) { state = 'esc'; return; }
      } else if (state === 'ss3') {
        state = 'text';
        return;
      } else if (state === 'csi') {
        const cp = ch.codePointAt(0);
        if (cp >= 0x40 && cp <= 0x7e) {
          const sequence = csi + ch;
          if (sequence === '200~') pasting = true;
          if (sequence === '201~') pasting = false;
          state = 'text';
        } else if (cp >= 0x20 && cp <= 0x3f && csi.length < 32) {
          csi += ch;
        } else {
          state = 'text';
        }
        return;
      }
      if (ch === ESC) { state = 'esc'; return; }
      if (ch === CTRL_C) { finish(cancelled('Ctrl-C was pressed')); return; }
      if (ch === CTRL_D) {
        if (value === '') finish(cancelled('Ctrl-D was pressed on empty input'));
        return;
      }
      if (BACKSPACE.has(ch)) {
        if (value.length > 0) {
          const chars = [...value];
          chars.pop();
          value = chars.join('');
          output.write('\b \b');
        }
        return;
      }
      if (ENTER.has(ch)) {
        if (pasting) return;
        if (value.trim() === '') return;
        finish(null, value);
        return;
      }
      if (isControl(ch)) return;
      accept(ch);
    };

    function onData(chunk) {
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
      for (const ch of text) {
        if (finished) return;
        onChar(ch);
      }
    }
    function onEnd() { finish(cancelled('the input ended before Enter')); }
    function onError(error) { finish(cancelled(`the terminal reported an error (${error?.code ?? 'unknown'})`)); }

    input.on('data', onData);
    input.on('end', onEnd);
    input.on('error', onError);
    input.resume();
  });
}
