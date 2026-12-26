import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  build: {
    // 每次构建清空输出目录，避免旧哈希产物残留进 APK
    emptyOutDir: true,
  },
})
