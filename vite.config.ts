import { defineConfig } from 'vite'
import path from 'node:path'
import electron from 'vite-plugin-electron'
import react from '@vitejs/plugin-react'

// Preloads must be CommonJS-style scripts so they work inside the sandbox.
const preloadBuild = (name: string) => ({
  build: {
    outDir: 'dist-electron',
    lib: { entry: `electron/${name}.ts`, formats: ['cjs' as const], fileName: () => `${name}.mjs` },
    rollupOptions: { external: ['electron'], output: { inlineDynamicImports: true } },
  },
})

export default defineConfig({
  plugins: [
    react(),
    electron([
      {
        entry: 'electron/main.ts',
        vite: {
          build: {
            outDir: 'dist-electron',
            // Keep the media-session package external so electron-builder can unpack its .exe.
            rollupOptions: { external: ['electron', 'windows-media-sessions'] },
          },
        },
      },
      {
        entry: 'electron/preload.ts',
        onstart: (args) => args.reload(),
        vite: preloadBuild('preload'),
      },
      {
        entry: 'electron/overlay-preload.ts',
        onstart: (args) => args.reload(),
        vite: preloadBuild('overlay-preload'),
      },
    ]),
  ],
  build: {
    rollupOptions: {
      input: {
        main: path.join(__dirname, 'index.html'),
        overlay: path.join(__dirname, 'overlay.html'),
      },
    },
  },
})
