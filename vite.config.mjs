import { defineConfig } from 'vite';
import { configFile, createAiMiddleware } from './server/ai-proxy.mjs';

function aiProxyPlugin() {
  const file = configFile(process.env);
  return {
    name: 'wps-toolbox-ai-proxy',
    configureServer(server) {
      server.middlewares.use(createAiMiddleware(file));
    },
    configurePreviewServer(server) {
      server.middlewares.use(createAiMiddleware(file));
    },
  };
}

export default defineConfig({
  root: 'web', publicDir: false,
  plugins: [aiProxyPlugin()],
  server: {host: '127.0.0.1', port: 3889, strictPort: true, cors: false, fs: {strict: true}},
  preview: {host: '127.0.0.1', port: 3889, strictPort: true}
});
