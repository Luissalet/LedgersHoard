import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  root: 'client',
  // The page's texts pass through client/src/jsx on their way to the screen: that is where English comes in.
  plugins: [react({ jsxImportSource: '@ledger' }), tailwindcss()],
  resolve: { alias: { '@ledger': fileURLToPath(new URL('./client/src/jsx', import.meta.url)) } },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.VITE_PORT || 5173),
    proxy: {
      '/api': `http://127.0.0.1:${process.env.LEDGER_API_PORT || process.env.LEDGER_PORT || process.env.PORT || 5180}`,
    },
  },
});
