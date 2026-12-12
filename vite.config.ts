import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages serves this repo at /runtut/. Change base if the hosting path changes.
export default defineConfig({
  base: '/runtut/',
  plugins: [react()],
});
