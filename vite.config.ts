import { copyFileSync, mkdirSync } from 'node:fs'
import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Serve MediaPipe's runtime from our own origin so the app works offline.
mkdirSync('public/mediapipe', { recursive: true })
for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  copyFileSync(`node_modules/@mediapipe/tasks-vision/wasm/${file}`, `public/mediapipe/${file}`)
}

/**
 * MediaPipe posts usage metrics to Google and has no switch for it. Restricting
 * connections to our own origin makes the browser block that (it fails quietly).
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    transformIndexHtml(_html, { server }) {
      const policy = [
        "default-src 'self'",
        `script-src 'self' 'wasm-unsafe-eval'${server ? " 'unsafe-inline'" : ''}`,
        `style-src 'self'${server ? " 'unsafe-inline'" : ''}`,
        `connect-src 'self'${server ? ' ws: wss:' : ''}`,
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
      ].join('; ')
      return [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
      ]
    },
  }
}

// `--mode phone` serves over HTTPS on the local network; phones require HTTPS for the camera.
export default defineConfig(({ mode }) => ({
  server: { host: mode === 'phone' },
  preview: { host: mode === 'phone' },
  plugins: [
    react(),
    mode === 'phone' && basicSsl(),
    contentSecurityPolicy(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      manifest: {
        name: 'Pulsecam',
        short_name: 'Pulsecam',
        description: 'Estimates your pulse from the colour of your forehead.',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#fffdfb',
        theme_color: '#fffdfb',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,task}'],
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
      },
    }),
  ],
}))
