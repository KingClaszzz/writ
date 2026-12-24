import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
// Fills the few contract ids the no-script fallback in index.html shows.
const deployments = () => JSON.parse(readFileSync(new URL("../deployments/testnet.json", import.meta.url), "utf8"));

// Relative base so the build works from any static host or sub-folder.
// fs.allow lets the dev server read ../deployments and ../evidence.
export default defineConfig({
  base: "./",
  server: { fs: { allow: [".."] } },
  build: { target: "es2022", chunkSizeWarningLimit: 2500 },
  plugins: [
    {
      name: "writ-ids",
      transformIndexHtml(html) {
        const d = deployments();
        return html.replace("%WRIT_RELAYER%", d.writ.relayer).replace("%WRIT_AGENT%", d.writ.agent).replace("%CURVE_FACTORY%", d.curve.factory);
      },
    },
    {
      // Serves ../api/ballot.ts in dev, the way Vercel does in production.
      // It needs BALLOT_RELAY_KEY in ../.env. Without it the page falls back to the live relay.
      name: "ballot-api",
      apply: "serve",
      configureServer(server) {
        try {
          process.loadEnvFile(root + ".env");
        } catch {}
        server.middlewares.use("/api/ballot", async (req, res) => {
          const { POST } = await server.ssrLoadModule(root + "api/ballot.ts");
          let body = "";
          for await (const part of req) body += part;
          const r: Response = req.method === "POST" ? await POST(new Request("http://localhost/api/ballot", { method: "POST", body })) : new Response(null, { status: 405 });
          res.writeHead(r.status, { "Content-Type": "application/json" }).end(await r.text());
        });
      },
    },
  ],
});
