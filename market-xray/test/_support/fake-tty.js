// A fake raw-mode terminal for prompt tests. Each call to resume() (one per
// prompt) delivers the next scripted chunk, as a user types after seeing the
// prompt. setRawMode and pause calls are recorded; output is collected.
import { EventEmitter } from 'node:events';

/**
 * @param {{ chunks?: (string | Buffer)[], isTTY?: boolean, endWhenEmpty?: boolean }} [options]
 */
export function makeFakeTty({ chunks = [], isTTY = true, endWhenEmpty = false } = {}) {
  const queue = [...chunks];
  const input = new EventEmitter();
  const calls = { rawMode: [], pause: 0, resume: 0, reads: 0 };
  input.isTTY = isTTY;
  input.isRaw = false;
  if (isTTY) {
    input.setRawMode = (flag) => { calls.rawMode.push(flag); input.isRaw = flag; return input; };
  }
  input.resume = () => {
    calls.resume += 1;
    if (queue.length > 0) {
      const chunk = queue.shift();
      calls.reads += 1;
      setImmediate(() => input.emit('data', typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk));
    } else if (endWhenEmpty) {
      setImmediate(() => input.emit('end'));
    }
    return input;
  };
  input.pause = () => { calls.pause += 1; return input; };
  input.read = () => { calls.reads += 1; return null; };
  let text = '';
  const output = { write(s) { text += String(s); return true; }, get text() { return text; } };
  return { input, output, calls, push: (chunk) => queue.push(chunk), get pending() { return queue.length; } };
}
