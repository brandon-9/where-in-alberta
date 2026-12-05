import { defineConfig } from 'vite';

// Static site: relative base so dist/ can be hosted from any path (or opened from a sub-folder).
export default defineConfig({
  base: './',
  build: { target: 'es2020', chunkSizeWarningLimit: 1500 },
  server: { host: true },
});
