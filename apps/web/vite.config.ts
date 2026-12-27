import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [vue()],
  // Caddy does this in the built image.
  server: { proxy: { '/api': process.env['API_ADDRESS'] ?? 'http://127.0.0.1:3000' } },
});
