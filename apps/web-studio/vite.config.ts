import { defineConfig } from 'vite';

export default defineConfig({
  base: '/digitwin/',
  optimizeDeps: { exclude: ['occt-import-js'] },
  build: { target: 'esnext' },
});
