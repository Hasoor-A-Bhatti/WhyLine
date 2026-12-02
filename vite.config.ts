import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { whylineApiPlugin } from './server/viteApiPlugin';

const exaProxy = {
  '/api/exa': {
    target: 'https://api.exa.ai',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/exa/, ''),
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), whylineApiPlugin()],
  server: {
    port: 5173,
    proxy: exaProxy,
  },
  preview: {
    proxy: exaProxy,
  },
});
