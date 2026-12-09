import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { getEnv, handleChatRequest, handleTTSRequest } from './api/fish';

/**
 * Serve /api/tts and /api/chat during local development, keeping the Fish
 * Audio API key server-side (mirrors what the Vercel functions do in prod).
 */
function fishApiPlugin(serverEnv: ReturnType<typeof getEnv>): Plugin {
  return {
    name: 'fish-api-middleware',
    configureServer(server) {
      server.middlewares.use('/api/tts', (req, res) => {
        void handleTTSRequest(req, res, serverEnv);
      });
      server.middlewares.use('/api/chat', (req, res) => {
        void handleChatRequest(req, res, serverEnv);
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  // Empty prefix loads ALL vars from .env (including non-VITE FISH_* keys),
  // merged over the ambient process environment so shell exports also work.
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), '') } as Record<
    string,
    string | undefined
  >;
  const serverEnv = getEnv(env);

  return {
    plugins: [
      react(),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          name: "Bluey's House & Keepy Uppy 3D!",
          short_name: 'Heeler House',
          description: "Explore Bluey's house, yard, and backyard.",
          theme_color: '#9fd8ff',
          background_color: '#9fd8ff',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/icons/app-icon-192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: '/icons/app-icon-512.png',
              sizes: '512x512',
              type: 'image/png',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest,mp3}'],
          globIgnores: ['**/models/**', '**/bluey logo.png'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        },
      }),
      fishApiPlugin(serverEnv),
    ],
    server: {
      port: 5173,
      host: true,
    },
    build: {
      target: 'esnext',
      chunkSizeWarningLimit: 2000,
    },
  };
});
