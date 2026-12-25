import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
      '/uploads': 'http://127.0.0.1:8787',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        // 稳定依赖单独分包，业务迭代时浏览器可复用缓存
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (/\/react(-dom|-router|-is)?\/|\/scheduler\/|\/react-router\//.test(id)) return 'react-vendor'
          if (id.includes('/lucide-react/')) return 'icons-vendor'
          if (id.includes('/dayjs/')) return 'date-vendor'
        },
      },
    },
  },
})
