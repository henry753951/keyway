import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * Local dev runs on localhost (Passkeys refuse IP origins, and cookies are per host), so a
 * page opened at 127.0.0.1 is redirected there. Only browser page loads; API calls pass.
 */
const localhostOnly: Plugin = {
  name: "localhost-only",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const [host, port] = (req.headers.host ?? "").split(":");
      if (
        host === "127.0.0.1" &&
        req.method === "GET" &&
        req.headers.accept?.includes("text/html")
      ) {
        res.writeHead(307, { Location: `http://localhost:${port}${req.url ?? "/"}` }).end();
        return;
      }
      next();
    });
  },
};

const sourceUrl = process.env.VITE_KEYWAY_SOURCE_URL;
if (sourceUrl) {
  const url = new URL(sourceUrl);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash)
    throw new Error(
      "Set VITE_KEYWAY_SOURCE_URL to a public HTTPS source URL without credentials or parameters.",
    );
}

export default defineConfig({
  build: { license: { fileName: "third-party-notices.txt" } },
  plugins: [localhostOnly, react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    // xfwd: the API records the browser's address for the sign-in list (TRUST_PROXY).
    proxy: { "/api": { target: "http://127.0.0.1:3001", xfwd: true } },
  },
});
