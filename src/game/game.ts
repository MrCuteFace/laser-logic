import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { World } from "./world";
import { Input, Player } from "./player";
import { GrabManager, Switch } from "./mechanics";
import { buildLevelFromData, type LevelData, type LevelEntities } from "./leveldata";

const params = new URLSearchParams(location.search);
const DEBUG = params.has("debug");
const PLAYTEST = params.has("playtest");

/* ------------------------------------------------------------------ */
/* Renderer / scene / HUD scaffolding                                  */
/* ------------------------------------------------------------------ */

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <div id="hud">
    <div id="crosshair"></div>
    <div id="level"></div>
    <div id="tip"></div>
    <div id="msg"></div>
    <div id="controls">WASD move &middot; Space jump &middot; Shift sprint &middot; E grab/press &middot; R rotate &middot; T restart</div>
    <div id="fps"></div>
  </div>
  <div id="death"></div>
  <div id="fade"></div>
  <div id="overlay">
    <div id="overlay-card">
      <h1>LASER LAB</h1>
      <p>Beams open doors. Beams also kill. Jump over them &mdash; or hide behind what you carry.</p>
      <p class="small">Click to start</p>
    </div>
  </div>
  <div id="win">
    <div id="overlay-card">
      <h1>${PLAYTEST ? "PLAYTEST COMPLETE" : "ALL CHAMBERS COMPLETE"}</h1>
      <p>${PLAYTEST ? "The level is solvable." : "Every receiver lit, every door opened, hopefully few deaths."}</p>
      <p class="small">${PLAYTEST ? "Click to return to the editor" : "Click to start over"}</p>
    </div>
  </div>
`;
const tip = document.querySelector<HTMLDivElement>("#tip")!;
const msg = document.querySelector<HTMLDivElement>("#msg")!;
const overlay = document.querySelector<HTMLDivElement>("#overlay")!;
const fadeEl = document.querySelector<HTMLDivElement>("#fade")!;
const deathEl = document.querySelector<HTMLDivElement>("#death")!;
const winEl = document.querySelector<HTMLDivElement>("#win")!;
const levelEl = document.querySelector<HTMLDivElement>("#level")!;
const fpsEl = document.querySelector<HTMLDivElement>("#fps")!;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1114);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f94, 0.55));

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 120);

// high-performance: dual-GPU laptops otherwise hand Chrome the integrated GPU
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

// Metallic PBR (redirect cube, emitter) is black without an environment to reflect.
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.5;

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

let locked = false;
let winShown = false;
overlay.addEventListener("click", () => renderer.domElement.requestPointerLock());
winEl.addEventListener("click", () => {
  if (PLAYTEST) {
    location.href = "./?editor";
    return;
  }
  winShown = false;
  winEl.classList.remove("show");
  void loadLevel(0);
  renderer.domElement.requestPointerLock();
});
document.addEventListener("pointerlockchange", () => {
  locked = document.pointerLockElement === renderer.domElement;
  overlay.style.display = locked || DEBUG || winShown ? "none" : "flex";
});
if (DEBUG) overlay.style.display = "none";

/* ------------------------------------------------------------------ */
/* Level lifecycle                                                     */
/* ------------------------------------------------------------------ */

const input = new Input();
const player = new Player();
const playerBox = new THREE.Box3();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let levelIndex = 0;
let levelFiles: string[] = [];
let playtestData: LevelData | null = null;
let world: World | null = null;
let ents: LevelEntities | null = null;
let grab: GrabManager | null = null;
let grabBoxes: THREE.Box3[] = [];
let levelRoot: THREE.Group | null = null;
let transitioning = true;
let exitFired = false;
let respawnGrace = 0;

function flashMsg(text: string, ms = 3500): void {
  msg.textContent = text;
  msg.classList.add("show");
  setTimeout(() => msg.classList.remove("show"), ms);
}

async function loadLevel(i: number): Promise<void> {
  transitioning = true;
  fadeEl.classList.add("show");
  await sleep(360);
  if (levelRoot) scene.remove(levelRoot);
  levelIndex = i;
  levelRoot = new THREE.Group();
  scene.add(levelRoot);
  world = new World(levelRoot);
  let data: LevelData;
  if (PLAYTEST) {
    data = playtestData!;
  } else {
    const res = await fetch(`${import.meta.env.BASE_URL}levels/${levelFiles[i]}`, { cache: "no-store" });
    data = await res.json();
  }
  ents = await buildLevelFromData(data, world);
  grab = new GrabManager(camera, world);
  grabBoxes = ents.grabbables.map(() => new THREE.Box3());
  respawn();
  respawnGrace = 1;
  exitFired = false;
  levelEl.textContent = ents.name;
  (window as any).game = {
    player, camera, world, grab,
    level: ents,
    laser: ents.laser,
    levelIndex: () => levelIndex,
    loadLevel: (n: number) => loadLevel(n),
  };
  fadeEl.classList.remove("show");
  transitioning = false;
}

function respawn(): void {
  player.position.copy(ents!.spawn);
  player.velocity.set(0, 0, 0);
  player.yaw = ents!.spawnYaw;
  player.pitch = 0;
}

function die(): void {
  grab?.dropCarried(player);
  respawn();
  respawnGrace = 1.2;
  deathEl.classList.add("show");
  setTimeout(() => deathEl.classList.remove("show"), 450);
}

function beamTouchesPlayer(): boolean {
  const p = player.position;
  for (const { a, b } of ents!.laser.liveSegments) {
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const len = Math.hypot(abx, aby, abz);
    const steps = Math.max(1, Math.ceil(len / 0.25));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const dy = a.y + aby * t - p.y;
      // 0.18 ankle forgiveness: a beam skimming your feet mid-jump doesn't kill,
      // so reactive hops feel fair; walking into one at ground level still does.
      if (dy < 0.18 || dy > 1.5) continue;
      if (Math.hypot(a.x + abx * t - p.x, a.z + abz * t - p.z) < 0.25) return true;
    }
  }
  return false;
}

async function completeLevel(): Promise<void> {
  exitFired = true;
  if (!PLAYTEST && levelIndex + 1 < levelFiles.length) {
    localStorage.setItem("game3.level", String(levelIndex + 1));
    flashMsg("Chamber complete");
    await loadLevel(levelIndex + 1);
  } else {
    if (!PLAYTEST) localStorage.removeItem("game3.level");
    transitioning = true;
    winShown = true;
    document.exitPointerLock();
    winEl.classList.add("show");
  }
}

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */

let last = performance.now();
let fpsFrames = 0;
let fpsTime = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  const rawDelta = now - last;
  const dt = Math.min(rawDelta / 1000, 0.05);
  last = now;

  if (ents && world && grab && !transitioning) {
    const w = world;
    const lv = ents;
    const gm = grab;
    const active = locked || DEBUG;
    respawnGrace = Math.max(0, respawnGrace - dt);

    // Dynamic colliders: closed doors + grounded grabbables
    w.dynamicColliders.length = 0;
    for (const d of lv.doors) {
      if (d.isSolid()) w.dynamicColliders.push(d.colliderBox);
    }
    lv.grabbables.forEach((g, i) => {
      if (!g.carried) w.dynamicColliders.push(g.worldBox(grabBoxes[i]));
    });

    if (active) {
      player.update(dt, input, w.allColliders(), locked);
      gm.update(input, player);
    }
    player.applyToCamera(camera);
    scene.updateMatrixWorld();

    player.box(playerBox);
    for (const s of lv.switches) s.update(dt);
    for (const p of lv.plates) p.update(dt, playerBox, lv.grabbables);
    lv.laser.update();
    for (const r of lv.receivers) r.update(dt);
    for (const d of lv.doors) d.update(dt, playerBox);

    if (active && respawnGrace <= 0 && (beamTouchesPlayer() || player.position.y < -20)) die();

    if (gm.carried) {
      tip.textContent = "E — drop · R — rotate";
    } else {
      const t = gm.interactTarget();
      tip.textContent = t instanceof Switch ? "E — press" : t ? "E — grab · R — rotate" : "";
    }

    if (active && input.pressed.has("KeyT")) {
      void loadLevel(levelIndex);
    } else if (!exitFired && playerBox.intersectsBox(lv.exitZone)) {
      void completeLevel();
    }
  }

  renderer.render(scene, camera);
  input.endFrame();

  fpsFrames++;
  fpsTime += Math.min(rawDelta, 1000);
  if (fpsTime >= 500) {
    fpsEl.textContent = `${Math.round((fpsFrames * 1000) / fpsTime)} fps`;
    fpsFrames = 0;
    fpsTime = 0;
  }
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

async function boot(): Promise<void> {
  if (PLAYTEST) {
    const raw = localStorage.getItem("game3.playtest");
    if (!raw) throw new Error("No playtest level found — open the editor and press Playtest.");
    playtestData = JSON.parse(raw);
    await loadLevel(0);
    return;
  }
  const res = await fetch(import.meta.env.BASE_URL + "levels/manifest.json", { cache: "no-store" });
  levelFiles = await res.json();
  const startIndex = params.has("level")
    ? THREE.MathUtils.clamp((Number(params.get("level")) || 1) - 1, 0, levelFiles.length - 1)
    : THREE.MathUtils.clamp(Number(localStorage.getItem("game3.level") ?? "0") || 0, 0, levelFiles.length - 1);
  await loadLevel(startIndex);
}

boot().catch((err) => {
  console.error(err);
  flashMsg("Failed to load level — check the console.", 8000);
});
requestAnimationFrame(frame);
