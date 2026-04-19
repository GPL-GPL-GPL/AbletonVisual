import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true
  },
  build: {
    target: "es2022",
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("three/addons")) {
            return "three-addons";
          }
          if (id.includes("node_modules/three")) {
            return "three-vendor";
          }
          if (id.includes("node_modules/@tauri-apps")) {
            return "tauri-vendor";
          }
          return undefined;
        }
      }
    }
  },
  test: {
    environment: "node",
    include: ["src/renderer/**/*.test.ts"]
  }
});
