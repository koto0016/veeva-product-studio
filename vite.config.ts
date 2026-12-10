import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  // Use GitHub Pages subpath in production builds, root in local dev/test
  base: command === 'build' && process.env.GITHUB_PAGES === 'true'
    ? '/veeva-product-studio/'
    : '/',
  server: {
    port: 4173,
    strictPort: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
}));
