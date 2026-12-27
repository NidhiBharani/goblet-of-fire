import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const api = process.env['API_ADDRESS'] ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [vue()],
  // One style sheet, asked for with the app. A page whose own sheet got lost would be drawn without it.
  build: { cssCodeSplit: false },
  // Caddy does this in the built image.
  server: { proxy: { '/api': api, '/v1': api } },
});
