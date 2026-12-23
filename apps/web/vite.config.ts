import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { productName } from '@app/platform/contracts';
import { defineConfig, type Plugin } from 'vite';

// The tab title exists before any script runs: it comes from the same constant as the rest.
const productTitle: Plugin = {
  name: 'product-title',
  transformIndexHtml: (html) => html.replace('%PRODUCT_NAME%', productName),
};

export default defineConfig({
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    productTitle,
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    strictPort: true,
    // No changeOrigin: the API checks the browser's Origin header for CSRF and must see it intact.
    proxy: { '/api': { target: 'http://127.0.0.1:3100' } },
  },
});
