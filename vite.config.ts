import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const lean = fileURLToPath(new URL('./src/scene/three-lean.js', import.meta.url));
/** Leaves the unused WebGLRenderer out of the build, see src/scene/three-lean.js. */
const leanThree: Plugin = {
  name: 'pipelab-lean-three',
  apply: 'build',
  enforce: 'pre',
  resolveId: (source) => source === 'three' ? lean : null,
};

export default defineConfig({
  plugins: [leanThree, react()],
  // Found late through the lazily loaded scene; listing them avoids a reload on the first visit.
  optimizeDeps: { include: ['three', 'three/webgpu', 'three/tsl', '@react-three/fiber', '@react-three/drei'] },
  build: {
    // The 3D engine is loaded separately from the page and cached on its own.
    chunkSizeWarningLimit: 1100,
    rollupOptions: { output: { manualChunks: (id) => /node_modules[\\/]three[\\/]build[\\/]/.test(id) ? 'three' : undefined } },
  },
});
