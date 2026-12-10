import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4100',
        changeOrigin: true,
      },
      '/ios-apps': {
        target: 'http://127.0.0.1:4100',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://127.0.0.1:4100',
        ws: true,
      },
    },
  },
});
