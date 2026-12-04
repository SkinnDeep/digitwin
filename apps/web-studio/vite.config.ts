import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  base: mode === 'desktop' ? './' : '/digitwin/',
  optimizeDeps: { exclude: ['occt-import-js'] },
  build: { target: 'esnext' },
}));
