import { defineConfig, type Plugin } from "vite";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Dev-only endpoint the editor's "Publish" button posts to. Writes the level
 * JSON into public/levels/ and registers it in the manifest, so published
 * levels become part of the repo (and of any production build).
 */
function levelPublisher(): Plugin {
  return {
    name: "level-publisher",
    configureServer(server) {
      server.middlewares.use("/__publish-level", (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("POST only");
          return;
        }
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          try {
            const { slug, data } = JSON.parse(body) as { slug: string; data: unknown };
            if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error("bad slug (use a-z, 0-9, dashes)");
            const dir = path.resolve("public/levels");
            fs.mkdirSync(dir, { recursive: true });
            const file = `${slug}.json`;
            fs.writeFileSync(path.join(dir, file), JSON.stringify(data, null, 2));
            const manifestPath = path.join(dir, "manifest.json");
            const manifest: string[] = fs.existsSync(manifestPath)
              ? JSON.parse(fs.readFileSync(manifestPath, "utf-8"))
              : [];
            const existed = manifest.includes(file);
            if (!existed) manifest.push(file);
            fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: true, file, updated: existed, index: manifest.indexOf(file) + 1 }));
          } catch (err) {
            res.statusCode = 400;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ ok: false, error: String(err instanceof Error ? err.message : err) }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [levelPublisher()],
});
