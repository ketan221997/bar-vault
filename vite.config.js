import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Change 'bar-vault' to your actual GitHub repository name
export default defineConfig({
  plugins: [react()],
  base: '/bar-vault/',
})
