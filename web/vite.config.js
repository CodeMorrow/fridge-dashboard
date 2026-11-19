export default {
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
  // Old-engine default; Phase 5 may tighten this to ES5 if we fall back to WebView 44.
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2015' },
};
