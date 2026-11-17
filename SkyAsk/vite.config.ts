import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import appdevDesignMode from '@xagi/vite-plugin-design-mode';

// Optional template tooling emits invalid Windows imports in normal local preview.
// Enable it explicitly only in an environment that needs the design overlay.
const enableDesignMode = process.env.ENABLE_DESIGN_MODE === 'true';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), ...(enableDesignMode ? [appdevDesignMode()] : [])],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
});
