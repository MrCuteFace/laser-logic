// Decimates and texture-compresses the generated GLBs for real-time use.
// The paid originals are preserved once in public/models/source/ and every run
// re-optimizes from those, so this is safe to re-run with different settings.
// Usage: npm run optimize [-- --ratio 0.25 --texsize 1024]

import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, prune, simplify, textureCompress, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import * as fs from "node:fs";
import * as path from "node:path";

const args = process.argv.slice(2);
const argVal = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const RATIO = argVal("ratio", 0.25); // keep ~25% of triangles
const TEXSIZE = argVal("texsize", 1024);

const modelsDir = path.resolve("public/models");
const sourceDir = path.join(modelsDir, "source");
fs.mkdirSync(sourceDir, { recursive: true });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;

const triCount = (doc) =>
  doc
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce((sum, p) => sum + (p.getIndices()?.getCount() ?? p.getAttribute("POSITION").getCount()) / 3, 0);

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)}MB`;

for (const file of fs.readdirSync(modelsDir).filter((f) => f.endsWith(".glb"))) {
  const optimizedPath = path.join(modelsDir, file);
  const sourcePath = path.join(sourceDir, file);
  if (!fs.existsSync(sourcePath)) fs.copyFileSync(optimizedPath, sourcePath);

  const doc = await io.read(sourcePath);
  const trisBefore = triCount(doc);
  await doc.transform(
    dedup(),
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: RATIO, error: 0.001 }),
    textureCompress({ encoder: sharp, targetFormat: "webp", resize: [TEXSIZE, TEXSIZE], quality: 82 }),
    prune(),
  );
  await io.write(optimizedPath, doc);

  const before = fs.statSync(sourcePath).size;
  const after = fs.statSync(optimizedPath).size;
  console.log(
    `${file.padEnd(22)} ${mb(before).padStart(8)} -> ${mb(after).padStart(7)}   ` +
    `${Math.round(trisBefore).toLocaleString()} -> ${Math.round(triCount(doc)).toLocaleString()} tris`,
  );
}
console.log("\nDone. Originals preserved in public/models/source/");
