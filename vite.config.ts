import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: {
    __REVIEW_BUILD_ID__: JSON.stringify(mode === 'review' ? process.env.TAB_MANAGER_REVIEW_BUILD_ID ?? '' : ''),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        newtab: 'newtab.html',
        background: 'src/background/service-worker.ts',
      },
      output: {
        entryFileNames: (chunk) => {
          if (chunk.facadeModuleId && chunk.facadeModuleId.includes('service-worker')) {
            return 'background.js';
          }
          return 'assets/[name]-[hash].js';
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    globals: true,
  },
}));
