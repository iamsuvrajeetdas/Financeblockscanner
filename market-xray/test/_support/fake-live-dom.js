// The fake document for the slice 4 lookup: FakeDocument with the ids of ui/live.html
// instead of ui/index.html (same regex), plus the few element properties and events the
// lookup's wiring uses (value, disabled, open, listeners), a documentElement, and focus:
// focus() sets document.activeElement, and removing or moving a node that holds the
// focused element sends focus back to the body (null here), as browsers do.
// Every HTML-parsing entry point still throws.
import { readFileSync } from 'node:fs';
import { FakeDocument, FakeElement } from './fake-dom.js';

/** A node about to leave its place in the tree drops the focus it holds. */
function leave(node) {
  if (typeof node !== 'object' || node === null || node.nodeType !== 1 || node.parent === null) return;
  const doc = node.ownerDocument;
  if (doc.activeElement !== null && node.contains(doc.activeElement)) doc.activeElement = null;
}

export class FakeLiveElement extends FakeElement {
  constructor(doc, tag) {
    super(doc, tag);
    this.value = '';
    this.disabled = false;
    this.listeners = new Map();
  }

  get parentNode() {
    return this.parent;
  }

  /** Whether `node` is this element or one of its descendants. */
  contains(node) {
    for (let n = node; n !== null && n !== undefined; n = n.parent) if (n === this) return true;
    return false;
  }

  /** Make this element the document's active element (no focus events). */
  focus() {
    this.ownerDocument.activeElement = this;
  }

  append(...nodes) {
    for (const node of nodes) leave(node);
    super.append(...nodes);
  }

  replaceChildren(...nodes) {
    for (const child of this.childNodes) leave(child);
    super.replaceChildren(...nodes);
  }

  remove() {
    leave(this);
    super.remove();
  }

  /** Insert nodes just before this element, in order. */
  before(...nodes) {
    this.insertBeside(0, nodes);
  }

  /** Insert nodes just after this element, in order. */
  after(...nodes) {
    this.insertBeside(1, nodes);
  }

  insertBeside(offset, nodes) {
    const parent = this.parent;
    if (parent === null) return;
    const items = nodes.map((n) => (typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n));
    for (const node of items) {
      leave(node);
      if (node.parent) node.parent.childNodes = node.parent.childNodes.filter((n) => n !== node);
      node.parent = parent;
    }
    parent.childNodes.splice(parent.childNodes.indexOf(this) + offset, 0, ...items);
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }

  /** Call every listener for `type` with a minimal event; returns whether preventDefault() was called. */
  dispatch(type, fields = {}) {
    let prevented = false;
    const event = { type, target: this, preventDefault() { prevented = true; }, ...fields };
    for (const listener of this.listeners.get(type) ?? []) listener(event);
    return prevented;
  }
}

export class FakeLiveDocument extends FakeDocument {
  constructor() {
    super();
    /** The focused element, or null for the body. */
    this.activeElement = null;
    this.byId = new Map();
    const html = readFileSync(new URL('../../ui/live.html', import.meta.url), 'utf8');
    for (const m of html.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"/g)) {
      const el = this.createElement(m[1]);
      el.id = m[2];
      // Carry the static boolean attributes the page starts with.
      const tag = html.slice(m.index, html.indexOf('>', m.index));
      if (/\shidden(\s|$)/.test(tag)) el.hidden = true;
      if (/\sdisabled(\s|$)/.test(tag)) el.disabled = true;
      for (const a of tag.matchAll(/\s(aria-busy|role)="([^"]*)"/g)) el.setAttribute(a[1], a[2]);
      this.byId.set(m[2], el);
    }
    this.documentElement = this.createElement('html');
  }

  createElement(tag) {
    return new FakeLiveElement(this, tag);
  }
}
