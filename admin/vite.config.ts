import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// PWA de barra (CLAUDE.md, seccion 3 bis): la misma app, instalable desde
// Chrome. Se abre en el modo Barra (#/barra). La barra esta siempre online
// (Edge Function barra): el service worker solo guarda la app para que abra
// rapido; las llamadas a Supabase nunca pasan por la cache.
const pwa = VitePWA({
  registerType: 'autoUpdate',
  injectRegister: 'auto',
  includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
  manifest: {
    id: '/',
    name: 'Onticket',
    short_name: 'Onticket',
    description: 'Barra, stock y caja para clubes nocturnos. En la barra: escanear tickets y registrar retiros.',
    lang: 'es',
    start_url: '/#/barra',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    theme_color: '#7c3aed',
    background_color: '#0a0a0a',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
    navigateFallback: '/index.html',
    runtimeCaching: [],
    cleanupOutdatedCaches: true,
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: process.env.VITEST ? [react(), tailwindcss()] : [react(), tailwindcss(), pwa],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  // Solo en las pruebas: leer el SQL para comparar las paletas del panel con
  // las que acepta la base (src/lib/paletas.test.ts). El servidor de
  // desarrollo no expone nada fuera de admin/. Tambien los vectores del QR
  // (src/lib/qr/qr.test.ts lee ../qr/vectores.json, compartido con Kotlin).
  server: process.env.VITEST
    ? { fs: { allow: ['.', '../supabase/sql', '../qr'] } }
    : undefined,
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // Las pruebas no dependen de la region del .env de cada uno (lib/region.ts)
    env: { VITE_SUPABASE_FUNCTIONS_REGION: '' },
    // index.css se lee como texto en paletas.test.ts (?raw)
    css: { include: [/index\.css/] },
  },
})
