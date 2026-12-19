import * as THREE from "three";
import { World } from "./world";
import { createProp, type PropInstance } from "./props";
import {
  type ActivationSource,
  Door,
  Grabbable,
  PressureButton,
  Receiver,
  RedirectCube,
  Switch,
} from "./mechanics";
import { Emitter, LaserSystem } from "./laser";

/* ------------------------------------------------------------------ */
/* Level data format (what the editor edits and JSON files store)      */
/* ------------------------------------------------------------------ */

export const WALL_H = 3.2;
export const WALL_T = 0.3;
export const DOOR_W = 1.6; // opening width
export const DOOR_H = 2.3; // opening height

export type BoxKind = "wall" | "floor" | "ceiling" | "glass" | "trim";

export interface BoxData {
  kind: BoxKind;
  min: [number, number, number];
  max: [number, number, number];
}

export type WallPropType = "emitter" | "receiver" | "switch" | "vent" | "panel";
export type FloorPropType = "cube" | "crate" | "plate";

export interface FloorPropData {
  type: FloorPropType;
  id: string;
  x: number;
  z: number;
  turns?: number; // cubes only
}

export interface WallPropData {
  type: WallPropType;
  id: string;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  mode?: "toggle" | "timed"; // switches only
  seconds?: number;
}

export type PropData = FloorPropData | WallPropData;

export function isFloorProp(p: PropData): p is FloorPropData {
  return p.type === "cube" || p.type === "crate" || p.type === "plate";
}

export interface DoorData {
  id: string;
  /** Wall direction the door cuts through: "x" = wall plane at x=at. */
  axis: "x" | "z";
  /** Min coordinate of the 0.3-thick wall band the door sits in. */
  at: number;
  /** Doorway center along the wall. */
  c: number;
  inputs: string[];
  mode: "all" | "any";
}

export interface LevelData {
  name: string;
  spawn: { x: number; z: number; yawDeg: number };
  boxes: BoxData[];
  props: PropData[];
  doors: DoorData[];
  /** [x, z, power?] ceiling lights */
  lights: [number, number, number?][];
  exit: { center: [number, number, number]; size: [number, number, number] };
}

export interface LevelEntities {
  name: string;
  spawn: THREE.Vector3;
  spawnYaw: number;
  grabbables: Grabbable[];
  plates: PressureButton[];
  switches: Switch[];
  receivers: Receiver[];
  doors: Door[];
  laser: LaserSystem;
  exitZone: THREE.Box3;
  /** id -> component, for editor tooling */
  byId: Map<string, unknown>;
}

export function emptyLevel(name = "untitled"): LevelData {
  return {
    name,
    spawn: { x: 2, z: 2, yawDeg: -90 },
    boxes: [],
    props: [],
    doors: [],
    lights: [],
    exit: { center: [6, 1.2, 2], size: [2, 2.4, 2] },
  };
}

/* ------------------------------------------------------------------ */
/* Box subtraction: doors cut their openings out of walls/glass        */
/* ------------------------------------------------------------------ */

interface Rect3 {
  min: [number, number, number];
  max: [number, number, number];
}

function doorHole(d: DoorData): Rect3 {
  const half = DOOR_W / 2;
  if (d.axis === "x") {
    return { min: [d.at - 0.05, -0.05, d.c - half], max: [d.at + WALL_T + 0.05, DOOR_H, d.c + half] };
  }
  return { min: [d.c - half, -0.05, d.at - 0.05], max: [d.c + half, DOOR_H, d.at + WALL_T + 0.05] };
}

function overlaps(a: Rect3, b: Rect3): boolean {
  for (let i = 0; i < 3; i++) {
    if (a.max[i] <= b.min[i] || a.min[i] >= b.max[i]) return false;
  }
  return true;
}

/** Axis-aligned subtraction: peel slabs of `box` outside `hole`. */
function subtractBox(box: Rect3, hole: Rect3): Rect3[] {
  if (!overlaps(box, hole)) return [box];
  const out: Rect3[] = [];
  const rest: Rect3 = { min: [...box.min], max: [...box.max] };
  for (let axis = 0; axis < 3; axis++) {
    if (rest.min[axis] < hole.min[axis]) {
      const piece: Rect3 = { min: [...rest.min], max: [...rest.max] };
      piece.max[axis] = hole.min[axis];
      out.push(piece);
      rest.min[axis] = hole.min[axis];
    }
    if (rest.max[axis] > hole.max[axis]) {
      const piece: Rect3 = { min: [...rest.min], max: [...rest.max] };
      piece.min[axis] = hole.max[axis];
      out.push(piece);
      rest.max[axis] = hole.max[axis];
    }
  }
  return out.filter((r) => r.max[0] - r.min[0] > 0.001 && r.max[1] - r.min[1] > 0.001 && r.max[2] - r.min[2] > 0.001);
}

/* ------------------------------------------------------------------ */
/* Builder                                                             */
/* ------------------------------------------------------------------ */

const PROP_CFG = {
  cube: { file: "redirect-cube.glb", maxDim: 0.9, mount: "floor" as const },
  crate: { file: "storage-crate.glb", maxDim: 0.85, mount: "floor" as const },
  plate: { file: "pressure-button.glb", maxDim: 0.95, mount: "floor" as const },
  emitter: { file: "laser-emitter.glb", maxDim: 0.6, mount: "wall" as const },
  receiver: { file: "laser-receiver.glb", maxDim: 0.85, mount: "wall" as const },
  switch: { file: "control-panel.glb", maxDim: 0.9, mount: "wall" as const },
  panel: { file: "control-panel.glb", maxDim: 0.9, mount: "wall" as const },
  vent: { file: "wall-vent.glb", maxDim: 0.8, mount: "wall" as const },
  door: { file: "door-leaf.glb", height: 2.35, mount: "floor" as const },
};

const ZPLUS = new THREE.Vector3(0, 0, 1);

function solidify(world: World, p: PropInstance): void {
  p.collider.updateWorldMatrix(true, false);
  world.registerStatic(new THREE.Box3().setFromObject(p.collider));
}

function rectGrid(world: World, x1: number, x2: number, z1: number, z2: number): void {
  const pts: number[] = [];
  for (let x = Math.ceil(x1); x <= Math.floor(x2); x++) pts.push(x, 0.004, z1, x, 0.004, z2);
  for (let z = Math.ceil(z1); z <= Math.floor(z2); z++) pts.push(x1, 0.004, z, x2, 0.004, z);
  if (!pts.length) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xc2c8cc, transparent: true, opacity: 0.22 });
  world.root.add(new THREE.LineSegments(geo, mat));
}

export interface BuildOptions {
  /** Editor preview: don't render ceilings so the interior stays visible from above. */
  hideCeilings?: boolean;
}

export async function buildLevelFromData(data: LevelData, world: World, opts: BuildOptions = {}): Promise<LevelEntities> {
  const holes = data.doors.map(doorHole);

  // Geometry: walls/glass get door openings subtracted automatically.
  for (const b of data.boxes) {
    if (b.kind === "ceiling" && opts.hideCeilings) continue;
    let pieces: Rect3[] = [{ min: b.min, max: b.max }];
    if (b.kind === "wall" || b.kind === "glass") {
      for (const h of holes) pieces = pieces.flatMap((p) => subtractBox(p, h));
    }
    for (const p of pieces) {
      if (b.kind === "glass") {
        world.glass(p.min[0], p.max[0], p.min[1], p.max[1], p.min[2], p.max[2]);
      } else if (b.kind === "trim") {
        world.decor(p.min[0], p.max[0], p.min[1], p.max[1], p.min[2], p.max[2], world.trimMat);
      } else {
        const mat = b.kind === "floor" ? world.floorMat : b.kind === "ceiling" ? world.ceilingMat : world.wallMat;
        world.solid(p.min[0], p.max[0], p.min[1], p.max[1], p.min[2], p.max[2], mat);
      }
    }
    if (b.kind === "floor") rectGrid(world, b.min[0], b.max[0], b.min[2], b.max[2]);
  }

  // Lights
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (const [x, z, power] of data.lights) {
    world.decor(x - 0.9, x + 0.9, WALL_H - 0.03, WALL_H + 0.01, z - 0.35, z + 0.35, lightMat);
    const light = new THREE.PointLight(0xffffff, power ?? 22, 0, 2);
    light.position.set(x, WALL_H - 0.35, z);
    world.root.add(light);
  }

  // Props
  const byId = new Map<string, unknown>();
  const laser = new LaserSystem(world, world.root);
  const grabbables: Grabbable[] = [];
  const plates: PressureButton[] = [];
  const switches: Switch[] = [];
  const receivers: Receiver[] = [];

  const instances = await Promise.all(
    data.props.map((p) => createProp(PROP_CFG[p.type].file, PROP_CFG[p.type])),
  );
  data.props.forEach((p, i) => {
    const inst = instances[i];
    world.root.add(inst.group);
    world.raycastTargets.push(inst.collider);

    if (isFloorProp(p)) {
      inst.group.position.set(p.x, 0, p.z);
      if (p.type === "cube") {
        const cube = new RedirectCube(inst);
        cube.setTurns(p.turns ?? 0);
        grabbables.push(cube);
        byId.set(p.id, cube);
      } else if (p.type === "crate") {
        const crate = new Grabbable(inst);
        grabbables.push(crate);
        byId.set(p.id, crate);
      } else {
        inst.group.updateWorldMatrix(true, true);
        const plate = new PressureButton(inst, world);
        plates.push(plate);
        byId.set(p.id, plate);
      }
      return;
    }

    // wall-mounted
    inst.group.position.set(p.x, p.y, p.z);
    inst.group.quaternion.setFromUnitVectors(ZPLUS, new THREE.Vector3(p.nx, 0, p.nz).normalize());
    solidify(world, inst);
    if (p.type === "emitter") {
      const e = new Emitter(inst);
      laser.addEmitter(e);
      byId.set(p.id, e);
    } else if (p.type === "receiver") {
      const r = new Receiver(inst);
      laser.addReceiver(r);
      receivers.push(r);
      byId.set(p.id, r);
    } else if (p.type === "switch") {
      const s = new Switch(inst, p.mode ?? "toggle", p.seconds ?? 5);
      switches.push(s);
      byId.set(p.id, s);
    } else {
      byId.set(p.id, inst); // vent / panel: decorative
    }
  });

  // Doors (after props so inputs can be resolved)
  const doorInstances = await Promise.all(data.doors.map(() => createProp(PROP_CFG.door.file, PROP_CFG.door)));
  const doors: Door[] = [];
  data.doors.forEach((d, i) => {
    const inst = doorInstances[i];
    world.root.add(inst.group);
    world.raycastTargets.push(inst.collider);

    const cx = d.axis === "x" ? d.at + WALL_T / 2 : d.c;
    const cz = d.axis === "x" ? d.c : d.at + WALL_T / 2;
    inst.group.position.set(cx, 0, cz);
    inst.group.rotation.y = d.axis === "x" ? Math.PI / 2 : 0;

    const lampMat = new THREE.MeshBasicMaterial({ color: 0xb03434 });
    for (const side of [-1, 1]) {
      const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.09, 24), lampMat);
      if (d.axis === "x") {
        lamp.position.set(cx + side * (WALL_T / 2 + 0.02), 2.62, cz);
        lamp.rotation.y = side * (Math.PI / 2);
      } else {
        lamp.position.set(cx, 2.62, cz + side * (WALL_T / 2 + 0.02));
        if (side < 0) lamp.rotation.y = Math.PI;
      }
      world.root.add(lamp);
    }

    const size = d.axis === "x"
      ? new THREE.Vector3(0.45, DOOR_H, DOOR_W + 0.1)
      : new THREE.Vector3(DOOR_W + 0.1, DOOR_H, 0.45);
    const box = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(cx, DOOR_H / 2, cz), size);

    const sources = d.inputs
      .map((id) => byId.get(id))
      .filter((c): c is ActivationSource => !!c && typeof (c as ActivationSource).isActive === "function");
    const gate: ActivationSource[] =
      d.mode === "any" && sources.length > 0
        ? [{ isActive: () => sources.some((s) => s.isActive()) }]
        : sources;
    const door = new Door(inst, gate, box, lampMat);
    doors.push(door);
    byId.set(d.id, door);
  });

  // Exit marker: soft blue volume so players (and the editor) can see it.
  const exitCenter = new THREE.Vector3(...data.exit.center);
  const exitSize = new THREE.Vector3(...data.exit.size);
  const exitMesh = new THREE.Mesh(
    new THREE.BoxGeometry(exitSize.x, exitSize.y, exitSize.z),
    new THREE.MeshBasicMaterial({
      color: 0x4fd2ff,
      transparent: true,
      opacity: 0.07,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  exitMesh.position.copy(exitCenter);
  world.root.add(exitMesh);
  const exitRing = new THREE.Mesh(
    new THREE.RingGeometry(0.5, 0.62, 40),
    new THREE.MeshBasicMaterial({ color: 0x4fd2ff, transparent: true, opacity: 0.5, depthWrite: false }),
  );
  exitRing.rotation.x = -Math.PI / 2;
  exitRing.position.set(exitCenter.x, 0.015, exitCenter.z);
  world.root.add(exitRing);

  return {
    name: data.name,
    spawn: new THREE.Vector3(data.spawn.x, 0.05, data.spawn.z),
    spawnYaw: (data.spawn.yawDeg * Math.PI) / 180,
    grabbables,
    plates,
    switches,
    receivers,
    doors,
    laser,
    exitZone: new THREE.Box3().setFromCenterAndSize(exitCenter, exitSize),
    byId,
  };
}
