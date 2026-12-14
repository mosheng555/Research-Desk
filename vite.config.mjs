import { defineConfig } from 'vite';

export default defineConfig({ base: './', build: {
  target: 'es2022',
  // The renderer's font-src policy allows local files only.
  assetsInlineLimit: path => /\.(woff2?|ttf)$/i.test(path) ? false : undefined,
} });
