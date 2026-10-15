// A small fake document for rendering tests in Node: just the DOM calls ui/render.js
// makes. Every HTML-parsing entry point throws, so a renderer that tries one fails.
// Elements named by id in ui/index.html exist up front, as the static page provides them.
import { readFileSync } from 'node:fs';

class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this.data = String(text);
    this.parent = null;
  }

  get textContent() {
    return this.data;
  }
}

const refuse = (name) => () => {
  throw new Error(`render used ${name}, which parses HTML`);
};

export class FakeElement {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.parent = null;
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.className = '';
    this.id = '';
    this.hidden = false;
  }

  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }

  get textContent() {
    return this.childNodes.map((n) => n.textContent).join('');
  }

  set textContent(value) {
    this.replaceChildren();
    if (value !== '' && value !== null && value !== undefined) this.append(new FakeText(value));
  }

  set innerHTML(_) { refuse('innerHTML')(); }

  set outerHTML(_) { refuse('outerHTML')(); }

  append(...nodes) {
    for (const raw of nodes) {
      const node = typeof raw === 'string' ? new FakeText(raw) : raw;
      if (node.parent) node.parent.childNodes = node.parent.childNodes.filter((n) => n !== node);
      node.parent = this;
      this.childNodes.push(node);
    }
  }

  replaceChildren(...nodes) {
    for (const n of this.childNodes) n.parent = null;
    this.childNodes = [];
    this.append(...nodes);
  }

  remove() {
    if (this.parent) this.parent.childNodes = this.parent.childNodes.filter((n) => n !== this);
    this.parent = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    // An SVG node's class is set as an attribute, as browsers do.
    if (name === 'class') this.className = String(value);
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  get classes() {
    return this.className.split(' ').filter(Boolean);
  }

  /** Descendant elements, depth first. */
  *descendants() {
    for (const child of this.children) {
      yield child;
      yield* child.descendants();
    }
  }

  /** Supports `.class` and `tag` selectors only. */
  querySelectorAll(selector) {
    const match = selector.startsWith('.')
      ? (el) => el.classes.includes(selector.slice(1))
      : (el) => el.tagName === selector.toUpperCase();
    return [...this.descendants()].filter(match);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

FakeElement.prototype.insertAdjacentHTML = refuse('insertAdjacentHTML');

export class FakeDocument {
  constructor() {
    this.byId = new Map();
    const html = readFileSync(new URL('../../ui/index.html', import.meta.url), 'utf8');
    for (const m of html.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"/g)) {
      const el = this.createElement(m[1]);
      el.id = m[2];
      this.byId.set(m[2], el);
    }
  }

  createElement(tag) {
    return new FakeElement(this, tag);
  }

  /** An SVG element: the namespace is not modelled, and the element is a plain fake element. */
  createElementNS(_namespace, tag) {
    return this.createElement(tag);
  }

  createTextNode(text) {
    return new FakeText(text);
  }

  getElementById(id) {
    return this.byId.get(id) ?? null;
  }
}

FakeDocument.prototype.write = refuse('document.write');
