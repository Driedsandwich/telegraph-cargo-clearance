import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';

// Exercise the page entry points with in-memory fetch responses and the DOM operations they use.
class Element {
  children = [];
  dataset = {};
  handlers = {};
  attributes = {};
  classList = { toggle() {} };
  value = '';
  disabled = false;
  hidden = false;

  constructor(tag) { this.tagName = tag; }
  get textContent() { return this.children.map((child) => child.textContent ?? child).join(''); }
  set textContent(text) { this.children = [String(text)]; }
  get cells() { return this.children; }
  get childNodes() { return this.children; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
}

export async function startPage(script, routes, setup = () => {}) {
  const nodes = new Map();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  }
  const document = {
    getElementById: get,
    createElement: (tag) => new Element(tag),
    createTextNode: (value) => value,
    querySelectorAll: () => [get('budget-main')],
  };
  const location = { href: 'http://local.invalid/', search: '' };
  setup(get, location, (tag) => new Element(tag));
  runInNewContext(readFileSync(script, 'utf8'), {
    document,
    location,
    history: { replaceState() {} },
    crypto: globalThis.crypto,
    URL,
    URLSearchParams,
    FormData: class { constructor() { return []; } },
    async fetch(path, options) {
      const handler = routes[path];
      assert.ok(handler, `Unexpected request to ${path}`);
      return Response.json(typeof handler === 'function' ? handler(options) : handler);
    },
  });
  await setImmediate();
  return {
    get,
    async event(id, type) {
      await get(id).handlers[type]({ preventDefault() {} });
    },
  };
}
