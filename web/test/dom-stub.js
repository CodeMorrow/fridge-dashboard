// Just enough DOM for util.h() and toast(), so the page's logic can be tested in plain Node.
export const toasts = [];
export const toastEls = [];
const el = () => ({ nodeType: 1, kids: [], style: {}, attrs: {}, setAttribute(k, v) { this.attrs = { ...this.attrs, [k]: v }; }, addEventListener(t, f) { this.on = this.on || {}; this.on[t] = f; }, remove() {}, appendChild(c) { this.kids.push(c); return c; }, set className(v) { this.cls = v; }, get className() { return this.cls || ''; }, get textContent() { return this.kids.map((k) => k.text ?? k.textContent).join(''); } });
globalThis.document = {
  createElement: () => el(),
  createTextNode: (text) => ({ nodeType: 3, text }),
  getElementById: () => ({ appendChild: (e) => { toasts.push(e.textContent); toastEls.push(e); } }),
};

// A message's own timer (up to 60 s) must not keep the test run alive.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => { const t = realTimeout(f, ms, ...a); if (ms >= 8000) t.unref(); return t; };

// The page talks to the server through XMLHttpRequest; in Node, route it to whatever `globalThis.fetch` fake a test installs.
globalThis.XMLHttpRequest = class {
  open(method, url) { this.method = method; this.url = url; this.headers = {}; globalThis.XMLHttpRequest.last = this; }
  abort() { if (this.done) return; this.done = true; clearTimeout(this.timer); if (this.onabort) this.onabort(); }
  setRequestHeader(k, v) { this.headers[k] = v; }
  send(body) {
    const timer = this.timer = this.timeout ? setTimeout(() => { if (!this.done) { this.done = true; if (this.ontimeout) this.ontimeout(); } }, this.timeout) : null;
    if (timer && timer.unref) timer.unref();
    globalThis.fetch(new URL(this.url, 'http://x').href, { method: this.method, headers: this.headers, body }).then(async (r) => {
      if (this.done) return;
      this.done = true; clearTimeout(timer);
      this.status = r.status; this.responseText = await r.text();
      if (this.onload) this.onload();
    }, () => { if (this.done) return; this.done = true; clearTimeout(timer); if (this.onerror) this.onerror(); });
  }
};
