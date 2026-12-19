// Text prompt -> fal.ai Flux concept image -> fal.ai Hunyuan3D -> GLB in public/models/
// Usage: npm run generate -- "a weathered treasure chest, game asset" chest

import { fal } from "@fal-ai/client";
import * as fs from "node:fs";
import * as path from "node:path";

const args = process.argv.slice(2);
const noPbr = args.includes("--no-pbr");
const [prompt, nameArg] = args.filter((a) => a !== "--no-pbr");

if (!prompt) {
  console.error('Usage: npm run generate -- "<image prompt>" [asset-name] [--no-pbr]');
  process.exit(1);
}

if (!process.env.FAL_KEY) {
  console.error("Missing FAL_KEY. Copy .env.example to .env and fill it in.");
  process.exit(1);
}

const name = nameArg ?? prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40);

const conceptDir = path.resolve("public/concepts");
const modelDir = path.resolve("public/models");
fs.mkdirSync(conceptDir, { recursive: true });
fs.mkdirSync(modelDir, { recursive: true });

console.log(`[1/3] Generating concept image for "${prompt}"...`);
const imageResult = await fal.subscribe("fal-ai/flux/dev", {
  input: {
    prompt: `${prompt}, single object, centered, plain neutral background, product photography style, game asset concept art`,
    image_size: "square_hd",
    num_images: 1,
  },
  logs: true,
  onQueueUpdate: (update) => {
    if (update.status === "IN_PROGRESS") {
      update.logs.map((log) => log.message).forEach((m) => console.log(`      ${m}`));
    }
  },
});

const image = imageResult.data.images?.[0];
if (!image) {
  throw new Error("Flux returned no images.");
}

// Already hosted on fal's CDN, so it can be passed straight to Hunyuan3D
// below without a separate upload step. Saved locally too for reference.
const imageUrl = image.url;
const conceptResponse = await fetch(imageUrl);
const imageBuffer = Buffer.from(await conceptResponse.arrayBuffer());
const conceptPath = path.join(conceptDir, `${name}.png`);
fs.writeFileSync(conceptPath, imageBuffer);
console.log(`      saved ${conceptPath}`);

console.log("[2/2] Generating 3D model (this can take a minute)...");
const result = await fal.subscribe("fal-ai/hunyuan-3d/v3.1/pro/image-to-3d", {
  input: {
    input_image_url: imageUrl,
    generate_type: "Normal",
    enable_pbr: !noPbr,
    // Kept at the API's floor on purpose: Hunyuan3D defaults to 500k faces,
    // which tanks real-time WebGL framerate. 40000 is the minimum accepted
    // and still needs decimation before real game use.
    face_count: 40000,
  },
  logs: true,
  onQueueUpdate: (update) => {
    if (update.status === "IN_PROGRESS") {
      update.logs.map((log) => log.message).forEach((m) => console.log(`      ${m}`));
    }
  },
});

const glbUrl = result.data.model_glb.url;
const glbResponse = await fetch(glbUrl);
const glbBuffer = Buffer.from(await glbResponse.arrayBuffer());
const glbPath = path.join(modelDir, `${name}.glb`);
fs.writeFileSync(glbPath, glbBuffer);

const manifestPath = path.join(modelDir, "manifest.json");
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf-8")) : [];
const entry = { name, file: `${name}.glb`, prompt, createdAt: new Date().toISOString() };
const next = [...manifest.filter((e) => e.name !== name), entry];
fs.writeFileSync(manifestPath, JSON.stringify(next, null, 2));

console.log(`\nDone. Model saved to ${glbPath}`);
console.log(`Refresh the viewer (npm run dev) and pick "${name}" from the dropdown.`);
