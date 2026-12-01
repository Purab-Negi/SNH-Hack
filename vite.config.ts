import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { attachSync, handleApi } from './server/sync.ts';

/** Runs the sync server inside the Vite dev server so `npm run dev` is all you need. */
function continuumSync(): Plugin {
  return {
    name: 'continuum-sync',
    configureServer(server) {
      if (server.httpServer) attachSync(server.httpServer as import('node:http').Server);
      server.middlewares.use((req, res, next) => {
        if (!handleApi(req, res)) next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), continuumSync()],
  server: { port: 5173, watch: { ignored: ['**/data/**'] } },
  build: {
    chunkSizeWarningLimit: 600, // three.js is ~540 kB minified on its own
    rollupOptions: {
      output: {
        manualChunks: { three: ['three'], gsap: ['gsap'], react: ['react', 'react-dom'] },
      },
    },
  },
});
