import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const { API_PORT, APP_BASE_URL } = loadEnv(mode, process.cwd(), ['API_PORT', 'APP_BASE_URL'])
  const appPort = APP_BASE_URL ? new URL(APP_BASE_URL).port : ''

  return {
    plugins: [vue()],
    server: {
      port: Number(appPort || 5173),
      strictPort: true,
      proxy: {
        '/api': `http://localhost:${API_PORT || 3001}`,
      },
    },
  }
})
