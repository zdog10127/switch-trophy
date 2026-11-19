import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/hub/',
  plugins: [react()],
  server: {
    port: 5175,
    proxy: {
      '/api': 'http://127.0.0.1:4777',
      '/proofs': 'http://127.0.0.1:4777',
      '/ws': { target: 'ws://127.0.0.1:4777', ws: true },
    },
  },
});
