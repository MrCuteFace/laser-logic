// Asset viewer (original prototype UI). Reachable at /?viewer
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

interface ManifestEntry {
  name: string;
  file: string;
  prompt: string;
  createdAt: string;
}

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <select id="model-select" style="position:absolute;top:12px;left:12px;z-index:1;font:14px sans-serif;padding:4px;"></select>
  <div id="hint" style="position:absolute;top:12px;right:12px;z-index:1;font:12px sans-serif;color:#888;max-width:260px;"></div>
`;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1a1a1a);

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.01, 100);
camera.position.set(2, 2, 3);

const renderer = new THREE.WebGLRenderer({ antialias: true });
// Capping pixel ratio at 2 avoids rendering 3x+ resolution on high-DPI
// displays, which was the main framerate killer last time around.
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.5));
const keyLight = new THREE.DirectionalLight(0xffffff, 2);
keyLight.position.set(3, 5, 2);
scene.add(keyLight);

const grid = new THREE.GridHelper(10, 20, 0x444444, 0x2a2a2a);
scene.add(grid);

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const loader = new GLTFLoader();
let currentModel: THREE.Object3D | null = null;

function frameObject(object: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3()).length();
  const center = box.getCenter(new THREE.Vector3());
  object.position.sub(center);
  const dist = size * 1.2 || 3;
  camera.position.set(dist, dist * 0.7, dist);
  camera.near = dist / 100;
  camera.far = dist * 100;
  camera.updateProjectionMatrix();
  controls.target.set(0, 0, 0);
  controls.update();
}

function loadModel(file: string) {
  if (currentModel) {
    scene.remove(currentModel);
    currentModel = null;
  }
  loader.load(
    `${import.meta.env.BASE_URL}models/${file}`,
    (gltf) => {
      currentModel = gltf.scene;
      scene.add(currentModel);
      frameObject(currentModel);
    },
    undefined,
    (err) => console.error(`Failed to load /models/${file}`, err),
  );
}

const select = document.querySelector<HTMLSelectElement>("#model-select")!;
const hint = document.querySelector<HTMLDivElement>("#hint")!;

select.addEventListener("change", () => {
  if (select.value) loadModel(select.value);
});

async function loadManifest() {
  try {
    const res = await fetch(import.meta.env.BASE_URL + "models/manifest.json", { cache: "no-store" });
    if (!res.ok) throw new Error("no manifest yet");
    const manifest: ManifestEntry[] = await res.json();
    if (manifest.length === 0) throw new Error("empty manifest");
    select.innerHTML = manifest.map((e) => `<option value="${e.file}">${e.name}</option>`).join("");
    loadModel(manifest[manifest.length - 1].file);
    hint.textContent = "";
  } catch {
    hint.textContent = 'No generated models yet. Run: npm run generate -- "prompt" name';
  }
}

loadManifest();

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();
