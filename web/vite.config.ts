import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

// `bun run dev` proxies the API to a gorkd running here (GORK_URL to pick another).
const gorkd = process.env.GORK_URL ?? "http://127.0.0.1:7777";

export default defineConfig({
  plugins: [vue({ features: { optionsAPI: false } }), tailwindcss()],
  build: { target: "es2022", assetsInlineLimit: 0 },
  server: {
    proxy: {
      // gorkd takes changes only from its own page, so the page's origin becomes gorkd's.
      "/api": { target: gorkd, changeOrigin: true, configure: (p) => p.on("proxyReq", (r) => (r.setHeader("origin", gorkd), r.removeHeader("sec-fetch-site"))) },
    },
  },
});
