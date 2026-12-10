import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const baseApi = process.env.KBO_BASE_API ?? 'http://127.0.0.1:5191';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      input: {
        assistant: path.resolve(__dirname, 'assistant.html'),
        base: path.resolve(__dirname, 'base.html'),
        reader: path.resolve(__dirname, 'reader.html'),
        welcome: path.resolve(__dirname, 'welcome.html'),
        workspace: path.resolve(__dirname, 'workspace.html'),
      },
    },
  },
  server: {
    proxy: {
      '/api/base': { target: baseApi, changeOrigin: false },
      '/api/docs': { target: baseApi, changeOrigin: false },
      '/api/ai': { target: baseApi, changeOrigin: false },
    },
  },
});
