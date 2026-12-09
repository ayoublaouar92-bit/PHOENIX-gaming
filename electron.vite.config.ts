import { defineConfig } from "electron-vite"
import { resolve } from "node:path"
import react from "@vitejs/plugin-react"

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: resolve(__dirname, "apps/desktop/src/main/index.ts"),
        external: ["electron", "better-sqlite3", "koffi"],
      },
      commonjsOptions: {
        ignoreDynamicRequires: true,
        dynamicRequireTargets: [
          resolve(__dirname, "node_modules/better-sqlite3/**/*"),
        ],
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: resolve(__dirname, "apps/desktop/src/preload/index.ts"),
        external: ["electron"],
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, "apps/renderer"),
    plugins: [react()],
    resolve: {
      alias: {
        "@": resolve(__dirname, "apps/renderer/src"),
      },
    },
    server: {
      host: true,
      port: 5173,
      proxy: {
        "/api": "http://127.0.0.1:3940",
        "/manifest.webmanifest": "http://127.0.0.1:3940",
      },
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, "apps/renderer/index.html"),
      },
    },
  },
})
