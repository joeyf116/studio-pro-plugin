import { defineConfig } from 'vite';

export default defineConfig({
  // Escape non-ASCII in the bundle so it renders the same whatever charset the WebView assumes.
  esbuild: { charset: 'ascii' },
  // Relative paths: the plugin serves files from its own resource root.
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: 'assets',
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
});
