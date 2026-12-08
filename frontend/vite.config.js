import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      // Dev: forward API calls to the Express backend.
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
      // Dev: local media driver (production images come from the CDN origin).
      '/media': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
});
