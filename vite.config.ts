import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const baseApi = process.env.KBO_BASE_API ?? 'http://127.0.0.1:5191';

export default defineConfig({
  root: 'web',
  publicDir: '../public',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        ai: path.resolve(__dirname, 'web/ai.html'),
        base: path.resolve(__dirname, 'web/base.html'),
        reader: path.resolve(__dirname, 'web/reader.html'),
        setup: path.resolve(__dirname, 'web/setup.html'),
        workspace: path.resolve(__dirname, 'web/workspace.html'),
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5181,
    strictPort: true,
    proxy: {
      '/api/base': { target: baseApi, changeOrigin: false },
      '/api/docs': { target: baseApi, changeOrigin: false },
      '/api/ai': { target: baseApi, changeOrigin: false },
    },
  },
});
