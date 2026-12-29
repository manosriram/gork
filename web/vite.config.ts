import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// `bun run dev` proxies the API to a server running here (GORK_URL to pick another).
const server = process.env.GORK_URL ?? "http://127.0.0.1:7777";

export default defineConfig({
  plugins: [vue({ features: { optionsAPI: false } }), tailwindcss()],
  build: { target: "es2022", assetsInlineLimit: 0 },
  server: {
    proxy: {
      // Gork takes changes only from its own page, so the page's origin becomes the server's.
      "/api": { target: server, changeOrigin: true, configure: (p) => p.on("proxyReq", (r) => (r.setHeader("origin", server), r.removeHeader("sec-fetch-site"))) },
    },
  },
});
