import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { World } from "../game/world";
import {
  buildLevelFromData,
  emptyLevel,
  isFloorProp,
  WALL_H,
  WALL_T,
  type BoxData,
  type FloorPropData,
  type FloorPropType,
  type LevelData,
  type LevelEntities,
  type PropData,
  type WallPropData,
} from "../game/leveldata";

/* ------------------------------------------------------------------ */
/* Drafts storage                                                      */
/* ------------------------------------------------------------------ */

interface Draft {
  name: string;
  updatedAt: string;
  data: LevelData;
}

const DRAFTS_KEY = "game3.drafts";
const CURRENT_KEY = "game3.currentDraft";

function loadDrafts(): Record<string, Draft> {
  try {
    return JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function saveDrafts(drafts: Record<string, Draft>): void {
  localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
}

function starterLevel(name: string): LevelData {
  const lvl = emptyLevel(name);
  lvl.boxes = makeRoomBoxes(0, 0, 12, 8);
  lvl.spawn = { x: 2, z: 4, yawDeg: -90 };
  lvl.exit = { center: [10, 1.2, 4], size: [2, 2.4, 2] };
  lvl.lights = [[4, 4], [8, 4]];
  return lvl;
}

function makeRoomBoxes(x1: number, z1: number, x2: number, z2: number): BoxData[] {
  return [
    { kind: "floor", min: [x1 - WALL_T, -WALL_T, z1 - WALL_T], max: [x2 + WALL_T, 0, z2 + WALL_T] },
    { kind: "ceiling", min: [x1 - WALL_T, WALL_H, z1 - WALL_T], max: [x2 + WALL_T, WALL_H + 0.3, z2 + WALL_T] },
    { kind: "wall", min: [x1 - WALL_T, 0, z1 - WALL_T], max: [x2 + WALL_T, WALL_H, z1] },
    { kind: "wall", min: [x1 - WALL_T, 0, z2], max: [x2 + WALL_T, WALL_H, z2 + WALL_T] },
    { kind: "wall", min: [x1 - WALL_T, 0, z1], max: [x1, WALL_H, z2] },
    { kind: "wall", min: [x2, 0, z1], max: [x2 + WALL_T, WALL_H, z2] },
  ];
}

/* ------------------------------------------------------------------ */
/* Editor state                                                        */
/* ------------------------------------------------------------------ */

type Tool =
  | "select" | "room" | "wall" | "glass" | "door" | "wire" | "delete"
  | "cube" | "crate" | "plate" | "emitter" | "receiver" | "switch" | "vent" | "panel"
  | "light" | "spawn" | "exit";

interface Selection {
  kind: "box" | "prop" | "door" | "light" | "spawn" | "exit";
  index: number;
}

let drafts = loadDrafts();
let currentId = localStorage.getItem(CURRENT_KEY) ?? "";
if (!drafts[currentId]) {
  currentId = `draft-${Date.now()}`;
  drafts[currentId] = { name: "my-first-level", updatedAt: new Date().toISOString(), data: starterLevel("my-first-level") };
  saveDrafts(drafts);
  localStorage.setItem(CURRENT_KEY, currentId);
}
let data: LevelData = drafts[currentId].data;

let tool: Tool = "select";
let selections: Selection[] = [];
let wireDoor: number | null = null;
const history: string[] = [];

const WALL_PROP_Y: Record<string, number> = { emitter: 0.45, receiver: 0.45, switch: 1.3, vent: 2.6, panel: 1.35 };
const snap = (v: number, step: number) => Math.round(v / step) * step;

function nextId(prefix: string): string {
  let n = 1;
  const ids = new Set([...data.props.map((p) => p.id), ...data.doors.map((d) => d.id)]);
  while (ids.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

const selKey = (s: Selection) => `${s.kind}:${s.index}`;
const isSelected = (s: Selection) => selections.some((x) => selKey(x) === selKey(s));

/* ------------------------------------------------------------------ */
/* DOM                                                                 */
/* ------------------------------------------------------------------ */

const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: "select", label: "Select", hint: "Click select · Shift-click adds · drag empty ground = box-select · drag selection = move · R rotate · Del delete" },
  { id: "room", label: "Room", hint: "Drag on the ground to create floor + walls + ceiling" },
  { id: "wall", label: "Wall", hint: "Drag on the ground to draw a wall segment" },
  { id: "glass", label: "Glass", hint: "Drag on the ground to draw a glass pane (lasers pass, you don't)" },
  { id: "door", label: "Door", hint: "Click a wall or glass face to cut a door into it" },
  { id: "wire", label: "Wire", hint: "Click a door, then click receivers/plates/switches to connect them" },
  { id: "delete", label: "Delete", hint: "Click anything to remove it (box-select + Del for many)" },
  { id: "cube", label: "Cube", hint: "Click the floor to place a redirect cube" },
  { id: "crate", label: "Crate", hint: "Click the floor to place a crate" },
  { id: "plate", label: "Plate", hint: "Click the floor to place a pressure plate" },
  { id: "emitter", label: "Emitter", hint: "Click a wall to mount a laser emitter (lethal!)" },
  { id: "receiver", label: "Receiver", hint: "Click a wall to mount a receiver" },
  { id: "switch", label: "Switch", hint: "Click a wall to mount a switch (toggle/timed — see panel)" },
  { id: "vent", label: "Vent", hint: "Decorative vent" },
  { id: "panel", label: "Panel", hint: "Decorative control panel" },
  { id: "light", label: "Light", hint: "Click to place a ceiling light" },
  { id: "spawn", label: "Spawn", hint: "Click the floor to set the player start (uses camera yaw)" },
  { id: "exit", label: "Exit", hint: "Click the floor to place the exit zone" },
];

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <div id="ed-top">
    <span class="ed-title">EDITOR</span>
    <input id="ed-name" title="Level name" />
    <select id="ed-drafts" title="Drafts"></select>
    <button id="ed-new">New</button>
    <button id="ed-dup">Duplicate</button>
    <button id="ed-del">Delete draft</button>
    <span class="ed-sep"></span>
    <select id="ed-official" title="Copy an official level into a draft"><option value="">Load official…</option></select>
    <button id="ed-import">Import</button>
    <button id="ed-export">Export</button>
    <span class="ed-sep"></span>
    <button id="ed-playtest" class="ed-primary">▶ Playtest</button>
    <button id="ed-publish" class="ed-accent">Publish</button>
    <a id="ed-back" href="/">back to game</a>
  </div>
  <div id="ed-tools"></div>
  <div id="ed-panel"></div>
  <div id="ed-status"></div>
  <input type="file" id="ed-file" accept=".json" style="display:none" />
`;

const toolsEl = document.querySelector<HTMLDivElement>("#ed-tools")!;
const panelEl = document.querySelector<HTMLDivElement>("#ed-panel")!;
const statusEl = document.querySelector<HTMLDivElement>("#ed-status")!;
const nameEl = document.querySelector<HTMLInputElement>("#ed-name")!;
const draftsEl = document.querySelector<HTMLSelectElement>("#ed-drafts")!;
const officialEl = document.querySelector<HTMLSelectElement>("#ed-official")!;
const fileEl = document.querySelector<HTMLInputElement>("#ed-file")!;

toolsEl.innerHTML = TOOLS.map((t) => `<button data-tool="${t.id}">${t.label}</button>`).join("");
toolsEl.querySelectorAll("button").forEach((b) =>
  b.addEventListener("click", () => setTool(b.dataset.tool as Tool)),
);

function setTool(t: Tool): void {
  tool = t;
  wireDoor = null;
  toolsEl.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.dataset.tool === t));
  statusEl.textContent = TOOLS.find((x) => x.id === t)?.hint ?? "";
}

/* ------------------------------------------------------------------ */
/* three.js scene                                                      */
/* ------------------------------------------------------------------ */

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14181c);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f94, 0.65));

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 300);
camera.position.set(6, 9, 14);
let camYaw = 0;
let camPitch = -0.7;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.5;

window.addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const groundGrid = new THREE.GridHelper(200, 200, 0x2c3238, 0x22272c);
groundGrid.position.y = -0.001;
scene.add(groundGrid);

let root = new THREE.Group();
scene.add(root);
let world = new World(root);
let ents: LevelEntities | null = null;

const helperRoot = new THREE.Group();
scene.add(helperRoot);

const selGroup = new THREE.Group();
scene.add(selGroup);

const previewMesh = new THREE.Mesh(
  new THREE.BoxGeometry(1, 1, 1),
  new THREE.MeshBasicMaterial({ color: 0x4fd2ff, transparent: true, opacity: 0.25, depthWrite: false }),
);
previewMesh.visible = false;
scene.add(previewMesh);

let pickMeshes: THREE.Mesh[] = [];
const invisibleMat = new THREE.MeshBasicMaterial({ visible: false });

function rebuildHelpers(): void {
  helperRoot.clear();
  pickMeshes = [];

  const addPick = (mesh: THREE.Mesh, info: Selection) => {
    mesh.userData.pick = info;
    helperRoot.add(mesh);
    pickMeshes.push(mesh);
  };

  data.boxes.forEach((b, i) => {
    // Ceilings are hidden in the editor and would steal clicks from above —
    // they are only selectable via box-select (which reads the data directly).
    if (b.kind === "ceiling") return;
    const size = new THREE.Vector3(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), invisibleMat);
    mesh.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    addPick(mesh, { kind: "box", index: i });
  });

  data.props.forEach((p, i) => {
    const y = isFloorProp(p) ? 0.5 : p.y;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), invisibleMat);
    mesh.position.set(p.x, y, p.z);
    addPick(mesh, { kind: "prop", index: i });
  });

  data.doors.forEach((d, i) => {
    const cx = d.axis === "x" ? d.at + WALL_T / 2 : d.c;
    const cz = d.axis === "x" ? d.c : d.at + WALL_T / 2;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(d.axis === "x" ? 0.6 : 1.7, 2.3, d.axis === "x" ? 1.7 : 0.6), invisibleMat);
    mesh.position.set(cx, 1.15, cz);
    addPick(mesh, { kind: "door", index: i });
  });

  data.lights.forEach(([x, z], i) => {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xffe9a8 }),
    );
    mesh.position.set(x, WALL_H - 0.5, z);
    addPick(mesh, { kind: "light", index: i });
  });

  const spawnCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.3, 0.9, 16),
    new THREE.MeshBasicMaterial({ color: 0x69df8b }),
  );
  spawnCone.position.set(data.spawn.x, 0.45, data.spawn.z);
  addPick(spawnCone, { kind: "spawn", index: 0 });
  const yaw = (data.spawn.yawDeg * Math.PI) / 180;
  const arrowDir = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  helperRoot.add(new THREE.ArrowHelper(arrowDir, new THREE.Vector3(data.spawn.x, 0.9, data.spawn.z), 1.1, 0x69df8b, 0.35, 0.2));

  const ex = data.exit;
  const exitMesh = new THREE.Mesh(new THREE.BoxGeometry(...ex.size), invisibleMat);
  exitMesh.position.set(...ex.center);
  addPick(exitMesh, { kind: "exit", index: 0 });

  const lineMat = new THREE.LineBasicMaterial({ color: 0x4fd2ff, transparent: true, opacity: 0.6 });
  for (const d of data.doors) {
    const cx = d.axis === "x" ? d.at + WALL_T / 2 : d.c;
    const cz = d.axis === "x" ? d.c : d.at + WALL_T / 2;
    for (const id of d.inputs) {
      const p = data.props.find((pp) => pp.id === id);
      if (!p) continue;
      const py = isFloorProp(p) ? 0.4 : p.y;
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(cx, 2.45, cz),
        new THREE.Vector3(p.x, py, p.z),
      ]);
      helperRoot.add(new THREE.Line(geo, lineMat));
    }
  }
}

function selectionBox(s: Selection): THREE.Box3 | null {
  const box = new THREE.Box3();
  if (s.kind === "box") {
    const b = data.boxes[s.index];
    if (!b) return null;
    box.min.set(...b.min);
    box.max.set(...b.max);
  } else if (s.kind === "prop") {
    const p = data.props[s.index];
    if (!p) return null;
    const y = isFloorProp(p) ? 0.5 : p.y;
    box.setFromCenterAndSize(new THREE.Vector3(p.x, y, p.z), new THREE.Vector3(1.1, 1.1, 1.1));
  } else if (s.kind === "door") {
    const d = data.doors[s.index];
    if (!d) return null;
    const cx = d.axis === "x" ? d.at + WALL_T / 2 : d.c;
    const cz = d.axis === "x" ? d.c : d.at + WALL_T / 2;
    box.setFromCenterAndSize(new THREE.Vector3(cx, 1.15, cz), new THREE.Vector3(d.axis === "x" ? 0.7 : 1.8, 2.4, d.axis === "x" ? 1.8 : 0.7));
  } else if (s.kind === "light") {
    const l = data.lights[s.index];
    if (!l) return null;
    box.setFromCenterAndSize(new THREE.Vector3(l[0], WALL_H - 0.5, l[1]), new THREE.Vector3(0.7, 0.7, 0.7));
  } else if (s.kind === "spawn") {
    box.setFromCenterAndSize(new THREE.Vector3(data.spawn.x, 0.5, data.spawn.z), new THREE.Vector3(0.9, 1.1, 0.9));
  } else {
    box.setFromCenterAndSize(new THREE.Vector3(...data.exit.center), new THREE.Vector3(...data.exit.size));
  }
  return box;
}

function updateSelectionHelpers(): void {
  selGroup.clear();
  for (const s of selections) {
    const box = selectionBox(s);
    if (box) selGroup.add(new THREE.Box3Helper(box, 0xffc14d));
  }
}

let rebuilding = false;
let rebuildPending = false;

async function rebuild(): Promise<void> {
  if (rebuilding) {
    rebuildPending = true;
    return;
  }
  rebuilding = true;
  try {
    scene.remove(root);
    root = new THREE.Group();
    scene.add(root);
    world = new World(root);
    ents = await buildLevelFromData(data, world, { hideCeilings: true });
    rebuildHelpers();
    updateSelectionHelpers();
  } catch (err) {
    console.error(err);
    statusEl.textContent = `Level build error: ${err}`;
  }
  rebuilding = false;
  if (rebuildPending) {
    rebuildPending = false;
    void rebuild();
  }
}

/* ------------------------------------------------------------------ */
/* Persistence + mutation                                              */
/* ------------------------------------------------------------------ */

function saveCurrent(): void {
  drafts[currentId] = { name: data.name, updatedAt: new Date().toISOString(), data };
  saveDrafts(drafts);
  renderDraftList();
}

function pushHistory(): void {
  history.push(JSON.stringify(data));
  if (history.length > 60) history.shift();
}

function mutate(fn: (d: LevelData) => void): void {
  pushHistory();
  fn(data);
  saveCurrent();
  void rebuild();
  renderPanel();
}

function undo(): void {
  const prev = history.pop();
  if (!prev) return;
  data = JSON.parse(prev);
  selections = [];
  wireDoor = null;
  saveCurrent();
  void rebuild();
  renderPanel();
}

function deleteSelections(items: Selection[]): void {
  mutate(() => {
    const removedIds: string[] = [];
    for (const i of items.filter((s) => s.kind === "prop").map((s) => s.index).sort((a, b) => b - a)) {
      const removed = data.props.splice(i, 1)[0];
      if (removed) removedIds.push(removed.id);
    }
    for (const i of items.filter((s) => s.kind === "door").map((s) => s.index).sort((a, b) => b - a)) {
      data.doors.splice(i, 1);
    }
    for (const i of items.filter((s) => s.kind === "box").map((s) => s.index).sort((a, b) => b - a)) {
      data.boxes.splice(i, 1);
    }
    for (const i of items.filter((s) => s.kind === "light").map((s) => s.index).sort((a, b) => b - a)) {
      data.lights.splice(i, 1);
    }
    for (const d of data.doors) d.inputs = d.inputs.filter((x) => !removedIds.includes(x));
  });
  selections = [];
  updateSelectionHelpers();
}

/* ------------------------------------------------------------------ */
/* Drafts UI                                                           */
/* ------------------------------------------------------------------ */

function renderDraftList(): void {
  draftsEl.innerHTML = Object.entries(drafts)
    .sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt))
    .map(([id, d]) => `<option value="${id}" ${id === currentId ? "selected" : ""}>${d.name}</option>`)
    .join("");
  nameEl.value = data.name;
}

function switchDraft(id: string): void {
  if (!drafts[id]) return;
  currentId = id;
  localStorage.setItem(CURRENT_KEY, id);
  data = drafts[id].data;
  selections = [];
  wireDoor = null;
  history.length = 0;
  renderDraftList();
  void rebuild();
  renderPanel();
}

draftsEl.addEventListener("change", () => switchDraft(draftsEl.value));
nameEl.addEventListener("change", () => mutate((d) => { d.name = nameEl.value || "untitled"; }));

document.querySelector("#ed-new")!.addEventListener("click", () => {
  const id = `draft-${Date.now()}`;
  drafts[id] = { name: "untitled", updatedAt: new Date().toISOString(), data: starterLevel("untitled") };
  saveDrafts(drafts);
  switchDraft(id);
});

document.querySelector("#ed-dup")!.addEventListener("click", () => {
  const id = `draft-${Date.now()}`;
  drafts[id] = {
    name: `${data.name}-copy`,
    updatedAt: new Date().toISOString(),
    data: JSON.parse(JSON.stringify({ ...data, name: `${data.name}-copy` })),
  };
  saveDrafts(drafts);
  switchDraft(id);
});

document.querySelector("#ed-del")!.addEventListener("click", () => {
  if (!confirm(`Delete draft "${data.name}"? This cannot be undone.`)) return;
  delete drafts[currentId];
  saveDrafts(drafts);
  const remaining = Object.keys(drafts);
  if (remaining.length) switchDraft(remaining[0]);
  else {
    const id = `draft-${Date.now()}`;
    drafts[id] = { name: "untitled", updatedAt: new Date().toISOString(), data: starterLevel("untitled") };
    saveDrafts(drafts);
    switchDraft(id);
  }
});

document.querySelector("#ed-export")!.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${data.name.replace(/[^a-z0-9-]+/gi, "-").toLowerCase() || "level"}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

document.querySelector("#ed-import")!.addEventListener("click", () => fileEl.click());
fileEl.addEventListener("change", async () => {
  const f = fileEl.files?.[0];
  if (!f) return;
  try {
    const imported = JSON.parse(await f.text()) as LevelData;
    const id = `draft-${Date.now()}`;
    drafts[id] = { name: imported.name ?? f.name, updatedAt: new Date().toISOString(), data: imported };
    saveDrafts(drafts);
    switchDraft(id);
  } catch (err) {
    alert(`Import failed: ${err}`);
  }
  fileEl.value = "";
});

async function loadOfficialList(): Promise<void> {
  try {
    const files: string[] = await (await fetch(import.meta.env.BASE_URL + "levels/manifest.json", { cache: "no-store" })).json();
    officialEl.innerHTML =
      `<option value="">Load official…</option>` +
      files.map((f) => `<option value="${f}">${f.replace(".json", "")}</option>`).join("");
  } catch {
    /* manifest missing is fine */
  }
}
officialEl.addEventListener("change", async () => {
  if (!officialEl.value) return;
  const lvl: LevelData = await (await fetch(`${import.meta.env.BASE_URL}levels/${officialEl.value}`, { cache: "no-store" })).json();
  const id = `draft-${Date.now()}`;
  drafts[id] = { name: `${lvl.name} (copy)`, updatedAt: new Date().toISOString(), data: { ...lvl, name: `${lvl.name} (copy)` } };
  saveDrafts(drafts);
  switchDraft(id);
  officialEl.value = "";
});
void loadOfficialList();

document.querySelector("#ed-playtest")!.addEventListener("click", () => {
  localStorage.setItem("game3.playtest", JSON.stringify(data));
  location.href = "/?playtest";
});

document.querySelector("#ed-publish")!.addEventListener("click", async () => {
  if (!data.boxes.some((b) => b.kind === "floor")) return alert("Add a floor before publishing.");
  const suggested = data.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/(^-|-$)/g, "");
  const slug = prompt("Publish as (a-z, 0-9, dashes):", suggested);
  if (!slug) return;
  try {
    const res = await fetch("/__publish-level", { method: "POST", body: JSON.stringify({ slug, data }) });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error);
    await loadOfficialList();
    alert(`${out.updated ? "Updated" : "Published"} "${slug}" — it is now official level #${out.index}. Play it at /?level=${out.index}`);
  } catch (err) {
    alert(`Publish failed: ${err}`);
  }
});

/* ------------------------------------------------------------------ */
/* Properties panel                                                    */
/* ------------------------------------------------------------------ */

function renderPanel(): void {
  const sel1 = selections.length === 1 ? selections[0] : null;
  let html = "";

  if (selections.length > 1) {
    const counts: Record<string, number> = {};
    for (const s of selections) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    html = `<h3>${selections.length} selected</h3>
      <p class="ed-hint">${Object.entries(counts).map(([k, n]) => `${n} ${k}${n > 1 ? (k === "box" ? "es" : "s") : ""}`).join(" · ")}</p>
      <p class="ed-hint">Drag any of them to move everything together · Del deletes all</p>
      <button id="ed-delsel">Delete selected</button>`;
  } else if (sel1?.kind === "prop") {
    const p = data.props[sel1.index];
    if (p) {
      html += `<h3>${p.type} <span class="ed-id">${p.id}</span></h3>`;
      if (p.type === "cube") {
        html += `<label>turns <input type="number" min="0" max="3" step="1" data-f="turns" value="${(p as FloorPropData).turns ?? 0}"/></label>`;
      }
      if (p.type === "switch") {
        const w = p as WallPropData;
        html += `<label>mode <select data-f="mode"><option ${w.mode !== "timed" ? "selected" : ""}>toggle</option><option ${w.mode === "timed" ? "selected" : ""}>timed</option></select></label>`;
        html += `<label>seconds <input type="number" min="1" max="60" step="0.5" data-f="seconds" value="${w.seconds ?? 5}"/></label>`;
      }
      if (!isFloorProp(p)) {
        html += `<label>height <input type="number" min="0.2" max="3" step="0.05" data-f="y" value="${(p as WallPropData).y}"/></label>`;
      }
      html += `<p class="ed-hint">Drag to move · R rotates · Del removes</p>`;
    }
  } else if (sel1?.kind === "door") {
    const d = data.doors[sel1.index];
    if (d) {
      html += `<h3>door <span class="ed-id">${d.id}</span></h3>`;
      html += `<label>opens when <select data-f="mode"><option ${d.mode === "all" ? "selected" : ""}>all</option><option ${d.mode === "any" ? "selected" : ""}>any</option></select> inputs active</label>`;
      html += `<div class="ed-list">${
        d.inputs.length
          ? d.inputs.map((id) => `<span class="ed-chip">${id}<button data-unwire="${id}">×</button></span>`).join("")
          : `<span class="ed-hint">no inputs — door stays closed</span>`
      }</div>`;
      html += `<p class="ed-hint">Use the Wire tool to connect inputs · drag to slide along wall</p>`;
    }
  } else if (sel1?.kind === "light") {
    const l = data.lights[sel1.index];
    if (l) html += `<h3>light</h3><label>power <input type="number" min="2" max="60" step="1" data-f="power" value="${l[2] ?? 22}"/></label>`;
  } else if (sel1?.kind === "box") {
    const b = data.boxes[sel1.index];
    if (b) html += `<h3>${b.kind}</h3><p class="ed-hint">${b.min.map((v) => v.toFixed(1)).join(", ")} → ${b.max.map((v) => v.toFixed(1)).join(", ")}<br/>Drag to move · Del removes</p>`;
  } else if (sel1?.kind === "spawn") {
    html += `<h3>spawn</h3><label>yaw° <input type="number" step="15" data-f="yawDeg" value="${data.spawn.yawDeg}"/></label>`;
  } else if (sel1?.kind === "exit") {
    html += `<h3>exit zone</h3>
      <label>width <input type="number" min="1" max="10" step="0.5" data-f="sx" value="${data.exit.size[0]}"/></label>
      <label>depth <input type="number" min="1" max="10" step="0.5" data-f="sz" value="${data.exit.size[2]}"/></label>`;
  }

  if (!html) {
    html = `<h3>no selection</h3><p class="ed-hint">Right-drag to look · WASD to fly · Q/E down/up · Shift fast<br/>Box-select: drag on empty ground · Ctrl+Z undo</p>`;
  }
  panelEl.innerHTML = html;

  panelEl.querySelector("#ed-delsel")?.addEventListener("click", () => deleteSelections(selections));

  panelEl.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-f]").forEach((inp) => {
    inp.addEventListener("change", () => {
      const f = inp.dataset.f!;
      const v = inp.value;
      mutate(() => {
        if (sel1?.kind === "prop") {
          const p = data.props[sel1.index] as PropData & Record<string, unknown>;
          if (f === "turns") p.turns = ((Number(v) % 4) + 4) % 4;
          else if (f === "seconds") p.seconds = Number(v);
          else if (f === "mode") p.mode = v as "toggle" | "timed";
          else if (f === "y") (p as WallPropData).y = Number(v);
        } else if (sel1?.kind === "door") {
          data.doors[sel1.index].mode = v as "all" | "any";
        } else if (sel1?.kind === "light") {
          data.lights[sel1.index][2] = Number(v);
        } else if (sel1?.kind === "spawn") {
          data.spawn.yawDeg = Number(v);
        } else if (sel1?.kind === "exit") {
          if (f === "sx") data.exit.size[0] = Number(v);
          else data.exit.size[2] = Number(v);
        }
      });
    });
  });
  panelEl.querySelectorAll<HTMLButtonElement>("[data-unwire]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.unwire!;
      mutate(() => {
        if (sel1?.kind === "door") {
          const d = data.doors[sel1.index];
          d.inputs = d.inputs.filter((x) => x !== id);
        }
      });
    });
  });
}

/* ------------------------------------------------------------------ */
/* Picking + tools                                                     */
/* ------------------------------------------------------------------ */

const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const mouseNDC = new THREE.Vector2();

function setMouse(e: MouseEvent): void {
  mouseNDC.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(mouseNDC, camera);
}

function groundPoint(e: MouseEvent): THREE.Vector3 | null {
  setMouse(e);
  const p = new THREE.Vector3();
  return raycaster.ray.intersectPlane(groundPlane, p) ? p : null;
}

function pick(e: MouseEvent): { info: Selection; point: THREE.Vector3; normal: THREE.Vector3 } | null {
  setMouse(e);
  const hits = raycaster.intersectObjects(pickMeshes, false);
  const h = hits[0];
  if (!h) return null;
  const normal = (h.face?.normal ?? new THREE.Vector3(0, 1, 0)).clone().transformDirection(h.object.matrixWorld);
  return { info: h.object.userData.pick as Selection, point: h.point, normal };
}

function wallPick(e: MouseEvent): { box: BoxData; point: THREE.Vector3; normal: THREE.Vector3 } | null {
  const p = pick(e);
  if (!p || p.info.kind !== "box") return null;
  if (Math.abs(p.normal.y) > 0.5) return null;
  const box = data.boxes[p.info.index];
  if (box.kind !== "wall" && box.kind !== "glass") return null;
  return { box, point: p.point, normal: p.normal };
}

let dragStart: THREE.Vector3 | null = null;
let dragKind: "room" | "wall" | "glass" | null = null;
let marqueeStart: THREE.Vector3 | null = null;
let marqueeAdditive = false;
let marqueeMoved = false;
let clickCandidate: Selection | null = null;
let downScreen = { x: 0, y: 0 };
let moveBase: LevelData | null = null; // snapshot at move-drag start
let moveStart: THREE.Vector3 | null = null;
let moveMoved = false;
let lookActive = false;

const SMALL_KINDS = new Set(["prop", "door", "light", "spawn", "exit"]);

renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());

renderer.domElement.addEventListener("mousedown", (e) => {
  if (e.button === 2) {
    lookActive = true;
    return;
  }
  if (e.button !== 0) return;

  if (tool === "room" || tool === "wall" || tool === "glass") {
    const g = groundPoint(e);
    if (g) {
      dragStart = new THREE.Vector3(snap(g.x, 0.5), 0, snap(g.z, 0.5));
      dragKind = tool;
    }
    return;
  }

  if (tool === "select") {
    const p = pick(e);
    const g = groundPoint(e);
    downScreen = { x: e.clientX, y: e.clientY };

    const startMove = () => {
      if (!g || !selections.length) return;
      moveStart = g.clone();
      moveBase = JSON.parse(JSON.stringify(data));
      moveMoved = false;
      pushHistory();
    };

    if (p && SMALL_KINDS.has(p.info.kind)) {
      // Small objects: select (or shift-toggle) and drag immediately.
      if (e.shiftKey) {
        if (isSelected(p.info)) selections = selections.filter((s) => selKey(s) !== selKey(p.info));
        else selections.push({ ...p.info });
      } else if (!isSelected(p.info)) {
        selections = [{ ...p.info }];
      }
      if (!e.shiftKey) startMove();
    } else if (p && isSelected(p.info) && !e.shiftKey) {
      // Grabbing an already-selected box drags the whole selection (move a room).
      startMove();
    } else {
      // Unselected box or empty space: tentative marquee. If the mouse doesn't
      // move it's a click — resolved on mouseup (select the box / clear).
      clickCandidate = p ? { ...p.info } : null;
      if (g) {
        marqueeStart = g.clone();
        marqueeAdditive = e.shiftKey;
        marqueeMoved = false;
      } else if (!e.shiftKey) {
        selections = [];
      }
    }
    updateSelectionHelpers();
    renderPanel();
    return;
  }

  if (tool === "delete") {
    const p = pick(e);
    if (!p) return;
    if (isSelected(p.info) && selections.length > 1) deleteSelections(selections);
    else deleteSelections([p.info]);
    return;
  }

  if (tool === "wire") {
    const p = pick(e);
    if (p?.info.kind === "door") {
      wireDoor = p.info.index;
      statusEl.textContent = `Wiring ${data.doors[wireDoor].id} — click receivers/plates/switches to toggle connections`;
      return;
    }
    if (p?.info.kind === "prop" && wireDoor !== null) {
      const prop = data.props[p.info.index];
      if (prop.type === "receiver" || prop.type === "plate" || prop.type === "switch") {
        mutate(() => {
          const d = data.doors[wireDoor!];
          d.inputs = d.inputs.includes(prop.id) ? d.inputs.filter((x) => x !== prop.id) : [...d.inputs, prop.id];
        });
      }
      return;
    }
    wireDoor = null;
    statusEl.textContent = TOOLS.find((x) => x.id === "wire")!.hint;
    return;
  }

  if (tool === "door") {
    const w = wallPick(e);
    if (!w) {
      statusEl.textContent = "Doors go on walls or glass — click a wall face.";
      return;
    }
    const axis: "x" | "z" = Math.abs(w.normal.x) > 0.5 ? "x" : "z";
    const centerA = axis === "x" ? (w.box.min[0] + w.box.max[0]) / 2 : (w.box.min[2] + w.box.max[2]) / 2;
    const c = axis === "x" ? snap(w.point.z, 0.5) : snap(w.point.x, 0.5);
    mutate(() => {
      data.doors.push({ id: nextId("d"), axis, at: +(centerA - WALL_T / 2).toFixed(3), c, inputs: [], mode: "all" });
    });
    return;
  }

  if (tool === "cube" || tool === "crate" || tool === "plate") {
    const g = groundPoint(e);
    if (!g) return;
    const prefix = tool === "cube" ? "c" : tool === "crate" ? "k" : "p";
    mutate(() => {
      data.props.push({ type: tool as FloorPropType, id: nextId(prefix), x: snap(g.x, 0.25), z: snap(g.z, 0.25), ...(tool === "cube" ? { turns: 0 } : {}) });
    });
    return;
  }

  if (tool === "emitter" || tool === "receiver" || tool === "switch" || tool === "vent" || tool === "panel") {
    const w = wallPick(e);
    if (!w) {
      statusEl.textContent = "Wall props need a wall — click a wall face.";
      return;
    }
    const n = new THREE.Vector3(Math.round(w.normal.x), 0, Math.round(w.normal.z));
    const alongX = Math.abs(n.z) > 0.5; // wall face runs along x
    const pos = {
      x: alongX ? snap(w.point.x, 0.25) : w.point.x,
      z: alongX ? w.point.z : snap(w.point.z, 0.25),
    };
    const prefix = tool === "emitter" ? "e" : tool === "receiver" ? "r" : tool === "switch" ? "s" : tool === "vent" ? "v" : "n";
    mutate(() => {
      data.props.push({
        type: tool as WallPropData["type"],
        id: nextId(prefix),
        x: +pos.x.toFixed(2),
        y: WALL_PROP_Y[tool],
        z: +pos.z.toFixed(2),
        nx: n.x,
        nz: n.z,
        ...(tool === "switch" ? { mode: "toggle" as const } : {}),
      });
    });
    return;
  }

  if (tool === "light") {
    const g = groundPoint(e);
    if (g) mutate(() => data.lights.push([snap(g.x, 0.5), snap(g.z, 0.5)]));
    return;
  }
  if (tool === "spawn") {
    const g = groundPoint(e);
    if (g) mutate(() => { data.spawn = { x: snap(g.x, 0.25), z: snap(g.z, 0.25), yawDeg: Math.round(((camYaw * 180) / Math.PI) / 15) * 15 }; });
    return;
  }
  if (tool === "exit") {
    const g = groundPoint(e);
    if (g) mutate(() => { data.exit.center = [snap(g.x, 0.25), data.exit.size[1] / 2, snap(g.z, 0.25)]; });
    return;
  }
});

/** Apply a snapped XZ translation to every selected entity, from the drag-start snapshot. */
function translateSelected(base: LevelData, dxRaw: number, dzRaw: number): void {
  const dx = snap(dxRaw, 0.25);
  const dz = snap(dzRaw, 0.25);
  for (const s of selections) {
    if (s.kind === "box") {
      const b = data.boxes[s.index];
      const ob = base.boxes[s.index];
      if (!b || !ob) continue;
      b.min = [ob.min[0] + dx, ob.min[1], ob.min[2] + dz];
      b.max = [ob.max[0] + dx, ob.max[1], ob.max[2] + dz];
    } else if (s.kind === "prop") {
      const p = data.props[s.index];
      const op = base.props[s.index];
      if (!p || !op) continue;
      p.x = op.x + dx;
      p.z = op.z + dz;
    } else if (s.kind === "door") {
      const d = data.doors[s.index];
      const od = base.doors[s.index];
      if (!d || !od) continue;
      if (d.axis === "x") {
        d.at = od.at + dx;
        d.c = od.c + dz;
      } else {
        d.at = od.at + dz;
        d.c = od.c + dx;
      }
    } else if (s.kind === "light") {
      const l = data.lights[s.index];
      const ol = base.lights[s.index];
      if (!l || !ol) continue;
      l[0] = ol[0] + dx;
      l[1] = ol[1] + dz;
    } else if (s.kind === "spawn") {
      data.spawn.x = base.spawn.x + dx;
      data.spawn.z = base.spawn.z + dz;
    } else if (s.kind === "exit") {
      data.exit.center[0] = base.exit.center[0] + dx;
      data.exit.center[2] = base.exit.center[2] + dz;
    }
  }
}

window.addEventListener("mousemove", (e) => {
  if (lookActive) {
    camYaw -= e.movementX * 0.0035;
    camPitch = THREE.MathUtils.clamp(camPitch - e.movementY * 0.0035, -1.45, 1.45);
    return;
  }

  if (dragStart && dragKind) {
    const g = groundPoint(e);
    if (!g) return;
    const end = new THREE.Vector3(snap(g.x, 0.5), 0, snap(g.z, 0.5));
    previewMesh.visible = true;
    if (dragKind === "room") {
      const min = new THREE.Vector3(Math.min(dragStart.x, end.x), 0, Math.min(dragStart.z, end.z));
      const max = new THREE.Vector3(Math.max(dragStart.x, end.x), 0.3, Math.max(dragStart.z, end.z));
      previewMesh.position.set((min.x + max.x) / 2, 0.15, (min.z + max.z) / 2);
      previewMesh.scale.set(Math.max(max.x - min.x, 0.1), 0.3, Math.max(max.z - min.z, 0.1));
    } else {
      const dx = Math.abs(end.x - dragStart.x);
      const dz = Math.abs(end.z - dragStart.z);
      const alongX = dx >= dz;
      const t = dragKind === "glass" ? 0.12 : WALL_T;
      if (alongX) {
        previewMesh.position.set((dragStart.x + end.x) / 2, WALL_H / 2, dragStart.z);
        previewMesh.scale.set(Math.max(dx, 0.1), WALL_H, t);
      } else {
        previewMesh.position.set(dragStart.x, WALL_H / 2, (dragStart.z + end.z) / 2);
        previewMesh.scale.set(t, WALL_H, Math.max(dz, 0.1));
      }
    }
    return;
  }

  if (marqueeStart) {
    if (Math.hypot(e.clientX - downScreen.x, e.clientY - downScreen.y) > 5) marqueeMoved = true;
    if (!marqueeMoved) return;
    const g = groundPoint(e);
    if (!g) return;
    previewMesh.visible = true;
    previewMesh.position.set((marqueeStart.x + g.x) / 2, 0.05, (marqueeStart.z + g.z) / 2);
    previewMesh.scale.set(Math.max(Math.abs(g.x - marqueeStart.x), 0.05), 0.1, Math.max(Math.abs(g.z - marqueeStart.z), 0.05));
    return;
  }

  if (moveStart && moveBase && tool === "select" && selections.length) {
    const sel1 = selections.length === 1 ? selections[0] : null;
    // Single wall prop: slide along its wall plane (keeps flush + height editing)
    if (sel1?.kind === "prop" && !isFloorProp(data.props[sel1.index])) {
      const w = data.props[sel1.index] as WallPropData;
      setMouse(e);
      const plane = new THREE.Plane(new THREE.Vector3(w.nx, 0, w.nz), -(w.nx * w.x + w.nz * w.z));
      const hit = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(plane, hit)) {
        if (Math.abs(w.nx) > 0.5) w.z = snap(hit.z, 0.25);
        else w.x = snap(hit.x, 0.25);
        w.y = THREE.MathUtils.clamp(snap(hit.y, 0.05), 0.2, WALL_H - 0.4);
        moveMoved = true;
      }
    } else {
      const g = groundPoint(e);
      if (g) {
        translateSelected(moveBase, g.x - moveStart.x, g.z - moveStart.z);
        moveMoved = true;
      }
    }
    updateSelectionHelpers();
  }
});

window.addEventListener("mouseup", (e) => {
  if (e.button === 2) {
    lookActive = false;
    return;
  }
  if (e.button !== 0) return;

  if (dragStart && dragKind) {
    const g = groundPoint(e);
    previewMesh.visible = false;
    if (g) {
      const end = new THREE.Vector3(snap(g.x, 0.5), 0, snap(g.z, 0.5));
      const start = dragStart;
      const kind = dragKind;
      dragStart = null;
      dragKind = null;
      if (start.distanceTo(end) >= 0.5) {
        mutate(() => {
          if (kind === "room") {
            const x1 = Math.min(start.x, end.x), x2 = Math.max(start.x, end.x);
            const z1 = Math.min(start.z, end.z), z2 = Math.max(start.z, end.z);
            data.boxes.push(...makeRoomBoxes(x1, z1, x2, z2));
          } else {
            const t = kind === "glass" ? 0.12 : WALL_T;
            const dx = Math.abs(end.x - start.x), dz = Math.abs(end.z - start.z);
            if (dx >= dz) {
              data.boxes.push({
                kind: kind === "glass" ? "glass" : "wall",
                min: [Math.min(start.x, end.x), 0, start.z - t / 2],
                max: [Math.max(start.x, end.x), WALL_H, start.z + t / 2],
              });
            } else {
              data.boxes.push({
                kind: kind === "glass" ? "glass" : "wall",
                min: [start.x - t / 2, 0, Math.min(start.z, end.z)],
                max: [start.x + t / 2, WALL_H, Math.max(start.z, end.z)],
              });
            }
          }
        });
      }
    } else {
      dragStart = null;
      dragKind = null;
    }
    return;
  }

  if (marqueeStart) {
    const g = groundPoint(e);
    previewMesh.visible = false;
    const start = marqueeStart;
    marqueeStart = null;

    if (!marqueeMoved) {
      // plain click: select the box under the cursor (or clear)
      if (clickCandidate) {
        if (marqueeAdditive) {
          if (isSelected(clickCandidate)) selections = selections.filter((s) => selKey(s) !== selKey(clickCandidate!));
          else selections.push(clickCandidate);
        } else {
          selections = [clickCandidate];
        }
      } else if (!marqueeAdditive) {
        selections = [];
      }
      clickCandidate = null;
      updateSelectionHelpers();
      renderPanel();
      return;
    }
    clickCandidate = null;
    if (!g) return;
    const x1 = Math.min(start.x, g.x), x2 = Math.max(start.x, g.x);
    const z1 = Math.min(start.z, g.z), z2 = Math.max(start.z, g.z);
    const found: Selection[] = [];
    if (x2 - x1 > 0.15 || z2 - z1 > 0.15) {
      // Boxes: fully contained in the rectangle (so a room-sized marquee grabs
      // the room, but a small marquee inside it doesn't grab the floor).
      data.boxes.forEach((b, i) => {
        if (b.min[0] >= x1 && b.max[0] <= x2 && b.min[2] >= z1 && b.max[2] <= z2) found.push({ kind: "box", index: i });
      });
      const inRect = (x: number, z: number) => x >= x1 && x <= x2 && z >= z1 && z <= z2;
      data.props.forEach((p, i) => { if (inRect(p.x, p.z)) found.push({ kind: "prop", index: i }); });
      data.doors.forEach((d, i) => {
        const cx = d.axis === "x" ? d.at + WALL_T / 2 : d.c;
        const cz = d.axis === "x" ? d.c : d.at + WALL_T / 2;
        if (inRect(cx, cz)) found.push({ kind: "door", index: i });
      });
      data.lights.forEach((l, i) => { if (inRect(l[0], l[1])) found.push({ kind: "light", index: i }); });
      if (inRect(data.spawn.x, data.spawn.z)) found.push({ kind: "spawn", index: 0 });
      if (inRect(data.exit.center[0], data.exit.center[2])) found.push({ kind: "exit", index: 0 });
    }
    if (marqueeAdditive) {
      for (const f of found) if (!isSelected(f)) selections.push(f);
    } else {
      selections = found;
    }
    updateSelectionHelpers();
    renderPanel();
    return;
  }

  if (moveStart) {
    moveStart = null;
    moveBase = null;
    if (moveMoved) {
      saveCurrent();
      void rebuild();
      renderPanel();
    } else {
      history.pop(); // click without movement: discard the speculative undo entry
    }
    moveMoved = false;
  }
});

/* ------------------------------------------------------------------ */
/* Keyboard: fly camera + shortcuts                                    */
/* ------------------------------------------------------------------ */

const keys = new Set<string>();
window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  keys.add(e.code);
  if (e.code === "KeyZ" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    undo();
    return;
  }
  if (e.code === "Escape") {
    selections = [];
    wireDoor = null;
    updateSelectionHelpers();
    renderPanel();
    return;
  }
  if (e.code === "Delete" || e.code === "Backspace") {
    if (selections.length) deleteSelections(selections);
    return;
  }
  if (e.code === "KeyR" && selections.length === 1 && selections[0].kind === "prop") {
    const sel = selections[0];
    mutate(() => {
      const p = data.props[sel.index];
      if (p.type === "cube") {
        const fp = p as FloorPropData;
        fp.turns = ((fp.turns ?? 0) + 1) % 4;
      } else if (!(p.type === "crate" || p.type === "plate")) {
        const w = p as WallPropData;
        const nx = w.nx, nz = w.nz;
        w.nx = nz;
        w.nz = -nx;
      }
    });
  }
});
window.addEventListener("keyup", (e) => keys.delete(e.code));
window.addEventListener("blur", () => keys.clear());

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */

let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  const speed = (keys.has("ShiftLeft") ? 22 : 9) * dt;
  const fwd = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw));
  const right = new THREE.Vector3(Math.cos(camYaw), 0, -Math.sin(camYaw));
  if (keys.has("KeyW")) camera.position.addScaledVector(fwd, speed);
  if (keys.has("KeyS")) camera.position.addScaledVector(fwd, -speed);
  if (keys.has("KeyD")) camera.position.addScaledVector(right, speed);
  if (keys.has("KeyA")) camera.position.addScaledVector(right, -speed);
  if (keys.has("KeyE")) camera.position.y += speed;
  if (keys.has("KeyQ")) camera.position.y -= speed;
  camera.rotation.order = "YXZ";
  camera.rotation.set(camPitch, camYaw, 0);

  scene.updateMatrixWorld();
  if (ents) {
    ents.laser.update(); // live beam preview while editing
    for (const r of ents.receivers) r.update(dt);
  }
  renderer.render(scene, camera);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

setTool("select");
renderDraftList();
renderPanel();
void rebuild();
requestAnimationFrame(frame);

(window as any).editor = {
  get data() { return data; },
  get selections() { return selections; },
  camera,
  setTool,
  mutate,
  rebuild: () => rebuild(),
  switchDraft,
  drafts: () => drafts,
  deleteSelections: () => deleteSelections(selections),
  select: (items: Selection[]) => {
    selections = items;
    updateSelectionHelpers();
    renderPanel();
  },
};
