import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  worker: { format: 'es' },
  build: {
    target: 'es2020',
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        // Long-lived vendor chunks: they change rarely, so browsers keep them
        // cached across deploys while app chunks update.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react'
          if (id.includes('@supabase')) return 'supabase'
          if (id.includes('lucide-react')) return 'icons'
          // Large and only needed for face checks / exams: own lazy chunks.
          if (id.includes('@vladmandic/face-api')) return 'face-api'
          if (id.includes('@vladmandic/human')) return 'human'
          if (id.includes('/qrcode/') || id.includes('/dijkstrajs/')) return 'qrcode'
          return 'vendor'
        },
      },
    },
  },
  server: {
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        ws: true,
      },
    },
  },
  preview: {
    // Railway (and most PaaS) inject PORT and need the server on 0.0.0.0.
    host: true,
    port: Number(process.env.PORT) || 4173,
    allowedHosts: true,
  },
})
