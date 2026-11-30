import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Em produção, o build é servido pelo próprio Nginx do gateway — mesmo
// origin dos serviços (AD-03), sem CORS e sem URL de API configurável
// em runtime: o frontend sempre chama caminhos relativos (/api/...,
// /socket.io/...).
//
// Em dev (`npm run dev`), não há gateway na frente do Vite, então os
// proxies abaixo encaminham /api/* e /socket.io/* (com upgrade de
// WebSocket, AD-06) para o gateway real rodando no Compose (porta 80,
// única porta exposta — ver §11).
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET ?? 'http://localhost',
        changeOrigin: true,
      },
      '/socket.io': {
        target: process.env.VITE_PROXY_TARGET ?? 'http://localhost',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
