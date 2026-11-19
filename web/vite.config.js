export default {
  server: { proxy: { '/api': 'http://127.0.0.1:8080' } },
  // Floor is WebView 61 (Pastigio M15R5 family); confirm with the Phase 5 probe.
  build: { outDir: 'dist', emptyOutDir: true, target: ['chrome61', 'safari11'] },
};
