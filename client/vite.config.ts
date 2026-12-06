import path from 'node:path';
import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * `npm run dev`        -> http://localhost:5173  (camera works: localhost counts as a secure context)
 * `npm run dev:https`  -> https://<your-ip>:5173 (needed to test the camera from a phone on your Wi-Fi)
 */
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'https' ? [basicSsl()] : [])],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  server: {
    port: 5173,
    host: mode === 'https' ? true : undefined,
    fs: { allow: ['..'] }, // the shared workspace package lives outside client/
    proxy: {
      '/api': { target: 'http://localhost:5000', changeOrigin: false },
      '/socket.io': { target: 'http://localhost:5000', ws: true, changeOrigin: false },
    },
  },
}));
