/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import pdfjs from './node_modules/pdfjs-dist/package.json'
import tesseract from './node_modules/tesseract.js/package.json'

const base = '/scanner-app/'
const deployUrl = 'https://amitmaity.github.io/scanner-app/'

export default defineConfig({
  base,
  define: {
    // scripts/copy-assets.js puts these files under their package's version.
    __TESSERACT_VERSION__: JSON.stringify(tesseract.version),
    __PDFJS_VERSION__: JSON.stringify(pdfjs.version),
  },
  // The OpenCV worker is a module worker (all Vite serves in dev).
  worker: {
    format: 'es',
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: [
        'favicon.svg',
        'robots.txt',
        'pwa-192.png',
        'pwa-512.png',
        'opencv/opencv.js',
      ],
      manifest: {
        id: deployUrl,
        name: 'Scanner App',
        short_name: 'Scanner',
        description: 'Document scanner with edge detection, enhancement, and PDF export',
        theme_color: '#1a73e8',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'any',
        scope: base,
        start_url: base,
        categories: ['productivity', 'utilities'],
        icons: [
          {
            src: 'pwa-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: 'pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,wasm}'],
        // Tens of MB that many people never need: cached on first use, below.
        globIgnores: ['tesseract/**', 'pdfjs/**'],
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/scanner-app\/opencv\//],
        // opencv.js is precached via includeAssets; the precache route answers
        // its requests before any runtime route would.
        runtimeCaching: [
          // These paths carry a version or hash, so a cached copy never goes stale.
          {
            urlPattern: /\/scanner-app\/tesseract\//,
            handler: 'CacheFirst',
            options: { cacheName: 'text-recognition', expiration: { maxEntries: 12 } },
          },
          {
            urlPattern: /\/scanner-app\/(pdfjs\/|assets\/pdf\.worker)/,
            handler: 'CacheFirst',
            options: { cacheName: 'pdf-import', expiration: { maxEntries: 40 } },
          },
          {
            urlPattern: ({ request }) => request.destination === 'document',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'html-cache',
              networkTimeoutSeconds: 3,
              expiration: {
                maxEntries: 4,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: true,
        navigateFallback: 'index.html',
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    restoreMocks: true,
  },
})
