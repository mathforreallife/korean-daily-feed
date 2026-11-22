/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The app uses hash routing (#/lesson), so a relative base lets the static
// build run from any host or sub-path (GitHub Pages, Netlify, Cloudflare...).
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Lets an iPhone on the same Wi-Fi open the dev server.
    host: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
    host: true,
  },
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts'],
    environment: 'node',
  },
});
