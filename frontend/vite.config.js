import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// `npm run dev`      → http://localhost:5173 (this machine only)
// `npm run dev:lan`  → https://<laptop-ip>:5173 for phones on your hotspot/Wi-Fi. HTTPS (self-signed) is
//                      required because browsers only expose WebCrypto (Verify page, Merkle checks) on
//                      secure origins. Your phone shows a one-time certificate warning.
export default defineConfig(({ mode }) => {
  const lan = mode === 'lan';
  return {
    plugins: [react(), tailwindcss(), ...(lan ? [basicSsl({ name: 'fundtrace-dev' })] : [])],
    server: {
      port: 5173,
      strictPort: true,
      host: lan ? '0.0.0.0' : 'localhost',
      proxy: {
        // Dev: forward API calls to the Express backend (which stays bound to this machine).
        '/api': { target: 'http://localhost:4000', changeOrigin: true },
        // Dev: local media driver (production images come from the CDN origin).
        '/media': { target: 'http://localhost:4000', changeOrigin: true },
      },
    },
  };
});
