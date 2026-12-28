import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const baseApi = process.env.KBO_BASE_API ?? 'http://127.0.0.1:5191';
const packageVersion = (
  JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as {
    version: string;
  }
).version;
const devTokenFile = path.resolve(__dirname, 'node_modules/.cache/kbo-web-token');

function readDevToken(): string | undefined {
  try {
    const token = fs.readFileSync(devTokenFile, 'utf8').trim();
    return token || undefined;
  } catch {
    return undefined;
  }
}

const proxyOptions = {
  target: baseApi,
  changeOrigin: false,
  configure: (proxy: {
    on: (
      event: 'proxyReq',
      listener: (proxyReq: { setHeader: (name: string, value: string) => void }) => void,
    ) => void;
  }) => {
    proxy.on('proxyReq', (proxyReq) => {
      const token = readDevToken();
      if (token) proxyReq.setHeader('authorization', `Bearer ${token}`);
    });
  },
};

export default defineConfig({
  root: 'web',
  publicDir: '../public',
  define: {
    __APP_VERSION__: JSON.stringify(packageVersion),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: ['react', 'react-dom', '@heroui/react', 'react-aria-components'],
    alias: [
      { find: /^ehi$/, replacement: path.resolve(__dirname, '../../package/ehi/index.ts') },
      { find: /^ehi\//, replacement: `${path.resolve(__dirname, '../../package/ehi')}/` },
      { find: /^shared\//, replacement: `${path.resolve(__dirname, '../../shared')}/` },
      { find: /^app$/, replacement: path.resolve(__dirname, '../../app/app/index.ts') },
      { find: /^app\//, replacement: `${path.resolve(__dirname, '../../app/app')}/` },
    ],
  },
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
    fs: {
      allow: [path.resolve(__dirname, '../..')],
    },
    proxy: {
      '/api': proxyOptions,
    },
  },
});
