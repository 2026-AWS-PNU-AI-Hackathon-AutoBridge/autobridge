import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
// Use the fixtures versioned with this frontend; sibling checkouts may use a different format.
const contracts = path.resolve(process.env.CONTRACTS_DIR ?? '../docs/contracts');
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': path.resolve('src'), '@contracts': contracts } },
  server: {
    port: 3000,
    strictPort: true,
    fs: { allow: ['..'] },
    proxy: { '/api': 'http://localhost:8080' },
  },
  build: { target: 'es2022' },
});
