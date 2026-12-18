import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// base: './' — работает и в корне домена (Netlify/Vercel), и в подпапке GitHub Pages
export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Astra Home',
        short_name: 'Astra',
        description:
          'Astra Home — домашний помощник для семьи: покупки, задачи, календарь, заметки, запасы и домашняя сеть. Работает офлайн.',
        lang: 'ru',
        dir: 'ltr',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0f1115',
        theme_color: '#5856d6',
        categories: ['productivity', 'utilities', 'lifestyle'],
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: 'pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        shortcuts: [
          {
            name: 'Добавить товар',
            short_name: 'Товар',
            description: 'Быстро добавить товар в список покупок',
            url: './?action=new-item',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Новая заметка',
            short_name: 'Заметка',
            description: 'Создать заметку',
            url: './?action=new-note',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
          {
            name: 'Календарь',
            short_name: 'Календарь',
            description: 'Открыть календарь событий и задач',
            url: './?action=calendar',
            icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
          },
        ],
        share_target: {
          action: './',
          method: 'GET',
          enctype: 'application/x-www-form-urlencoded',
          params: { title: 'title', text: 'text', url: 'url' },
        },
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        navigateFallback: './index.html',
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        // Запросы к Supabase не кэшируем — офлайн-данные берутся из IndexedDB,
        // а не из HTTP-кэша service worker'а.
        runtimeCaching: [
          {
            // Запросы к Supabase не кэшируем — офлайн-данные берутся из IndexedDB,
            // а не из HTTP-кэша service worker'а.
            urlPattern: /^https:\/\/.+\.supabase\.co\//,
            handler: 'NetworkOnly',
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: { port: 5173, host: true },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        // Выносим крупные библиотеки в отдельные чанки: они кэшируются
        // и не перезагружаются при обновлении кода приложения.
        manualChunks: {
          react: ['react', 'react-dom'],
          supabase: ['@supabase/supabase-js'],
          qrcode: ['qrcode'],
        },
      },
    },
  },
})