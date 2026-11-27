import { defineConfig, loadEnv } from 'vite'
import path from 'node:path'
import electron from 'vite-plugin-electron'
import react from '@vitejs/plugin-react'

const preloadBuild = (name: string) => ({
  build: {
    outDir: 'dist-electron',
    lib: {
      entry: `electron/${name}.ts`,
      formats: ['cjs' as const],
      fileName: () => `${name}.mjs`,
    },
    rollupOptions: {
      external: ['electron'],
      output: { inlineDynamicImports: true },
    },
  },
})

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) {
    throw new Error('Missing Supabase environment variables.')
  }

  const sharedDefines = {
    __SOUNAURA_SUPABASE_URL__: JSON.stringify(env.VITE_SUPABASE_URL),
    __SOUNAURA_SUPABASE_KEY__: JSON.stringify(env.VITE_SUPABASE_ANON_KEY),
  }

  return {
    define: sharedDefines,

    plugins: [
      react(),

      electron([
        {
          entry: 'electron/main.ts',
          vite: {
            define: sharedDefines,

            build: {
              outDir: 'dist-electron',
              rollupOptions: {
                external: ['electron', 'windows-media-sessions'],
              },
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

        {
          entry: 'electron/auth-preload.ts',
          onstart: (args) => args.reload(),
          vite: preloadBuild('auth-preload'),
        },
      ]),
    ],

    build: {
      rollupOptions: {
        input: {
          main: path.join(__dirname, 'index.html'),
          overlay: path.join(__dirname, 'overlay.html'),
          auth: path.join(__dirname, 'auth.html'),
        },
      },
    },
  }
})