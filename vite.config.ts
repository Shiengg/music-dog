import { defineConfig } from 'vite';

const API = `http://127.0.0.1:${process.env.PORT ?? 3001}`;

export default defineConfig({
  server: {
    host: process.env.VITE_HOST ?? '127.0.0.1',
    port: 5188,
    strictPort: true,
    proxy: {
      '/socket.io': { target: API, ws: true },
      '/api': { target: API },
      '/health': { target: API },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4188,
    strictPort: true,
  },
  build: {
    sourcemap: true,
    chunkSizeWarningLimit: 900,
  },
});
