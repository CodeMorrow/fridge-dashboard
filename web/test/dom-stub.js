// Just enough DOM for util.h() and toast(), so the page's logic can be tested in plain Node.
export const toasts = [];
const el = () => ({ kids: [], style: {}, setAttribute() {}, addEventListener() {}, remove() {}, appendChild(c) { this.kids.push(c); return c; }, set className(v) {}, get textContent() { return this.kids.map((k) => k.text ?? k.textContent).join(''); } });
globalThis.document = {
  createElement: () => el(),
  createTextNode: (text) => ({ nodeType: 3, text }),
  getElementById: () => ({ appendChild: (e) => { toasts.push(e.textContent); } }),
};
