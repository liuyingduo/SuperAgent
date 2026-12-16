// 仅用于在浏览器中预览界面（使用演示数据）
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  server: { port: 5288, strictPort: true }
})
