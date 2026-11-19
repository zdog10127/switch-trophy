import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `vite --mode teste` talks to the test server on 4799 (a throwaway data folder).
export default defineConfig(({ mode }) => {
  const api = mode === 'teste' ? 'http://127.0.0.1:4799' : 'http://127.0.0.1:4777';
  return {
    base: '/hub/',
    plugins: [react()],
    server: {
      port: 5175,
      proxy: {
        '/api': api,
        '/proofs': api,
        '/calibration': api,
        '/candidates': api,
        '/arte': api,
        '/ws': { target: api.replace('http', 'ws'), ws: true },
      },
    },
  };
});
