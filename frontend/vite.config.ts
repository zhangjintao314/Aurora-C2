import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

declare const process: { env: Record<string, string | undefined> };

const DEFAULT_API_TARGET = 'http://127.0.0.1:18080';

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, '.', '');
  const target = process.env.VITE_API_TARGET || fileEnv.VITE_API_TARGET || DEFAULT_API_TARGET;

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        // REST + operator/live WebSockets. /ws/agent is deliberately not
        // proxied: it is reserved for the Windows agent itself.
        '/api': {
          target,
          changeOrigin: true,
          ws: true,
        },
      },
    },
  };
});
