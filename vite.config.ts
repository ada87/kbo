import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const baseApi = process.env.KBO_BASE_API ?? 'http://127.0.0.1:5191';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        base: path.resolve(__dirname, 'base.html'),
        reader: path.resolve(__dirname, 'reader.html'),
      },
    },
  },
  server: {
    proxy: {
      '/api/base': { target: baseApi, changeOrigin: false },
      '/api/docs': { target: baseApi, changeOrigin: false },
    },
  },
});
