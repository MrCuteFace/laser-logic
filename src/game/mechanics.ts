import * as THREE from "three";
import type { PropInstance } from "./props";
import type { World } from "./world";
import type { Input, Player } from "./player";

export interface ActivationSource {
  isActive(): boolean;
}

const ACTIVE_BLUE = new THREE.Color(0x4fd2ff);
const IDLE_BLUE = new THREE.Color(0x14364a);
const IDLE_RED = new THREE.Color(0xb03434);
const tmpVec = new THREE.Vector3();
const tmpBox = new THREE.Box3();

/* ------------------------------------------------------------------ */
/* Grabbables                                                          */
/* ------------------------------------------------------------------ */

export class Grabbable {
  readonly group: THREE.Group;
  readonly collider: THREE.Mesh;
  readonly size: THREE.Vector3;
  carried = false;
  protected quarterTurns = 0;

  constructor(prop: PropInstance) {
    this.group = prop.group;
    this.collider = prop.collider;
    this.size = prop.size;
    this.collider.userData.component = this;
  }

  /** Conservative square-footprint AABB (valid at any 90° yaw). */
  worldBox(out: THREE.Box3): THREE.Box3 {
    const s = Math.max(this.size.x, this.size.z);
    tmpVec.set(this.group.position.x, this.group.position.y + this.size.y / 2, this.group.position.z);
    return out.setFromCenterAndSize(tmpVec, new THREE.Vector3(s, this.size.y, s));
  }

  rotate90(): void {
    this.quarterTurns = (this.quarterTurns + 1) % 4;
    this.group.rotation.y = (this.quarterTurns * Math.PI) / 2;
  }

  setTurns(n: number): void {
    this.quarterTurns = ((n % 4) + 4) % 4;
    this.group.rotation.y = (this.quarterTurns * Math.PI) / 2;
  }
}

export class RedirectCube extends Grabbable {
  constructor(prop: PropInstance) {
    super(prop);
    // Code-built marker so the player can read the output direction:
    // a small red arrow floating over the cube, pointing along local +Z.
    const marker = new THREE.Mesh(
      new THREE.ConeGeometry(0.07, 0.22, 12),
      new THREE.MeshBasicMaterial({ color: 0xff3b30 }),
    );
    marker.rotation.x = Math.PI / 2; // cone tip toward +Z
    marker.position.set(0, this.size.y + 0.12, 0.05);
    this.group.add(marker);
  }

  /** Beam exits from the cube center along the cube's facing direction. */
  outputDir(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, 1).applyQuaternion(this.group.quaternion);
    out.y = 0;
    return out.normalize();
  }

  beamCenter(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.group.position.x, this.group.position.y + this.size.y / 2, this.group.position.z);
  }
}

/* ------------------------------------------------------------------ */
/* Wall switch (E to press): toggle latch or timed window              */
/* ------------------------------------------------------------------ */

export class Switch implements ActivationSource {
  active = false;
  /** Seconds the timed mode stays on. Mutable so tests can extend it. */
  seconds: number;
  private readonly mode: "toggle" | "timed";
  private timer = 0;
  private t = 0;
  private readonly barMat: THREE.MeshBasicMaterial;

  constructor(prop: PropInstance, mode: "toggle" | "timed", seconds = 5) {
    this.mode = mode;
    this.seconds = seconds;
    prop.collider.userData.component = this;
    this.barMat = new THREE.MeshBasicMaterial({ color: IDLE_RED.clone() });
    const bar = new THREE.Mesh(new THREE.BoxGeometry(prop.size.x * 0.6, 0.07, 0.05), this.barMat);
    bar.position.set(0, -prop.size.y * 0.34, prop.size.z + 0.02);
    prop.group.add(bar);
  }

  press(): void {
    if (this.mode === "toggle") {
      this.active = !this.active;
    } else {
      this.active = true;
      this.timer = this.seconds;
    }
  }

  isActive(): boolean {
    return this.active;
  }

  remaining(): number {
    return this.mode === "timed" && this.active ? this.timer : Infinity;
  }

  update(dt: number): void {
    this.t += dt;
    if (this.mode === "timed" && this.active) {
      this.timer -= dt;
      if (this.timer <= 0) this.active = false;
    }
    let target = this.active ? ACTIVE_BLUE : IDLE_RED;
    // Blink warning when a timed window is about to close.
    if (this.mode === "timed" && this.active && this.timer < 2 && Math.sin(this.t * 14) > 0) {
      target = IDLE_RED;
    }
    this.barMat.color.lerp(target, Math.min(1, dt * 14));
  }
}

/* ------------------------------------------------------------------ */
/* Grab manager                                                        */
/* ------------------------------------------------------------------ */

export class GrabManager {
  carried: Grabbable | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world: World;
  readonly reach = 3.2;
  private readonly carryDistance = 1.7;

  constructor(camera: THREE.PerspectiveCamera, world: World) {
    this.camera = camera;
    this.world = world;
  }

  /** Raycast targets plus glass, so you can't grab or shove things through panes. */
  private castTargets(): THREE.Mesh[] {
    return this.world.grabBlockers.length
      ? this.world.raycastTargets.concat(this.world.grabBlockers)
      : this.world.raycastTargets;
  }

  /** Interactable under the crosshair and in reach: Grabbable or Switch. */
  interactTarget(): Grabbable | Switch | null {
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    this.raycaster.far = this.reach;
    for (const hit of this.raycaster.intersectObjects(this.castTargets(), false)) {
      const comp = hit.object.userData.component;
      if (comp instanceof Grabbable && !comp.carried) return comp;
      if (comp instanceof Switch) return comp;
      return null; // wall, glass or other solid blocks the ray
    }
    return null;
  }

  update(input: Input, player: Player): void {
    if (input.pressed.has("KeyE")) {
      if (this.carried) {
        this.dropCarried(player);
      } else {
        const t = this.interactTarget();
        if (t instanceof Switch) t.press();
        else if (t) {
          this.carried = t;
          t.carried = true;
        }
      }
    }
    if (input.pressed.has("KeyR")) {
      const t = this.carried ?? this.interactTarget();
      if (t instanceof Grabbable) t.rotate90();
    }
    if (this.carried) this.positionCarried();
  }

  private positionCarried(): void {
    const g = this.carried!;
    const dir = this.camera.getWorldDirection(tmpVec).clone();
    let dist = this.carryDistance;
    // Don't push the carried prop through walls or glass.
    this.raycaster.set(this.camera.position, dir);
    this.raycaster.far = this.carryDistance + 0.5;
    for (const hit of this.raycaster.intersectObjects(this.castTargets(), false)) {
      if (hit.object.userData.component === g) continue;
      dist = Math.max(0.6, hit.distance - 0.45);
      break;
    }
    g.group.position.set(
      this.camera.position.x + dir.x * dist,
      this.camera.position.y + dir.y * dist - g.size.y / 2,
      this.camera.position.z + dir.z * dist,
    );
  }

  dropCarried(player: Player): void {
    const g = this.carried;
    if (!g) return;
    this.carried = null;
    g.carried = false;

    // Keep the drop outside the player's own footprint — otherwise the cube
    // becomes a solid collider overlapping the player and the next collision
    // pass pops them on top of it.
    const half = Math.max(g.size.x, g.size.z) / 2;
    const minDist = player.radius + half + 0.05;
    const dx = g.group.position.x - player.position.x;
    const dz = g.group.position.z - player.position.z;
    const horiz = Math.hypot(dx, dz);
    if (horiz < minDist) {
      let nx: number, nz: number;
      if (horiz > 1e-3) {
        nx = dx / horiz;
        nz = dz / horiz;
      } else {
        const dir = this.camera.getWorldDirection(tmpVec);
        const len = Math.hypot(dir.x, dir.z) || 1;
        nx = dir.x / len;
        nz = dir.z / len;
      }
      g.group.position.x = player.position.x + nx * minDist;
      g.group.position.z = player.position.z + nz * minDist;
    }

    // Push out of any solid volume, then settle onto whatever is below.
    // "Up" competes with the horizontal pushes so that dropping over a low
    // solid (the pressure button, another cube) rests on top of it instead
    // of being shoved off sideways; deep overlaps (walls) still push out.
    const colliders = this.world.allColliders();
    for (let i = 0; i < 4; i++) {
      g.worldBox(tmpBox);
      let moved = false;
      for (const c of colliders) {
        if (!tmpBox.intersectsBox(c)) continue;
        const pushUp = c.max.y - tmpBox.min.y;
        const pushLeft = tmpBox.max.x - c.min.x;
        const pushRight = c.max.x - tmpBox.min.x;
        const pushBack = tmpBox.max.z - c.min.z;
        const pushFwd = c.max.z - tmpBox.min.z;
        const m = Math.min(pushUp, pushLeft, pushRight, pushBack, pushFwd);
        if (m === pushUp) g.group.position.y += pushUp + 0.01;
        else if (m === pushLeft) g.group.position.x -= pushLeft + 0.01;
        else if (m === pushRight) g.group.position.x += pushRight + 0.01;
        else if (m === pushBack) g.group.position.z -= pushBack + 0.01;
        else g.group.position.z += pushFwd + 0.01;
        moved = true;
        break;
      }
      if (!moved) break;
    }

    // Settle: raycast straight down from the prop center.
    tmpVec.set(g.group.position.x, g.group.position.y + g.size.y / 2, g.group.position.z);
    this.raycaster.set(tmpVec, new THREE.Vector3(0, -1, 0));
    this.raycaster.far = 30;
    let floorY = 0;
    for (const hit of this.raycaster.intersectObjects(this.castTargets(), false)) {
      if (hit.object.userData.component === g) continue;
      floorY = hit.point.y;
      break;
    }
    g.group.position.y = floorY;
  }
}

/* ------------------------------------------------------------------ */
/* Receiver                                                            */
/* ------------------------------------------------------------------ */

export class Receiver implements ActivationSource {
  /** Set by the LaserSystem each frame. */
  powered = false;
  readonly group: THREE.Group;
  private readonly glowMat: THREE.MeshBasicMaterial;
  private readonly glow: THREE.Mesh;
  private t = 0;

  constructor(prop: PropInstance) {
    this.group = prop.group;
    prop.collider.userData.component = this;
    this.glowMat = new THREE.MeshBasicMaterial({
      color: IDLE_BLUE.clone(),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.glow = new THREE.Mesh(new THREE.RingGeometry(prop.size.x * 0.28, prop.size.x * 0.4, 40), this.glowMat);
    this.glow.position.set(0, 0, prop.size.z + 0.03);
    this.group.add(this.glow);
  }

  isActive(): boolean {
    return this.powered;
  }

  update(dt: number): void {
    this.t += dt;
    const target = this.powered ? ACTIVE_BLUE : IDLE_BLUE;
    this.glowMat.color.lerp(target, Math.min(1, dt * 10));
    const pulse = this.powered ? 1 + Math.sin(this.t * 6) * 0.06 : 1;
    this.glow.scale.setScalar(pulse);
  }
}

/* ------------------------------------------------------------------ */
/* Pressure button                                                     */
/* ------------------------------------------------------------------ */

export class PressureButton implements ActivationSource {
  pressed = false;
  readonly group: THREE.Group;
  private readonly baseY: number;
  private readonly trigger = new THREE.Box3();
  private readonly ringMat: THREE.MeshBasicMaterial;

  constructor(prop: PropInstance, world: World) {
    this.group = prop.group;
    this.baseY = prop.group.position.y;
    prop.collider.userData.component = this;

    // Solid so the player can step onto it (player has step-up).
    const solid = new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(prop.group.position.x, this.baseY + prop.size.y / 2, prop.group.position.z),
      new THREE.Vector3(prop.size.x, prop.size.y, prop.size.z),
    );
    world.registerStatic(solid);

    this.trigger.setFromCenterAndSize(
      new THREE.Vector3(prop.group.position.x, this.baseY + prop.size.y + 0.3, prop.group.position.z),
      new THREE.Vector3(prop.size.x * 0.95, 0.7, prop.size.z * 0.95),
    );

    this.ringMat = new THREE.MeshBasicMaterial({
      color: IDLE_BLUE.clone(),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(prop.size.x * 0.52, prop.size.x * 0.62, 48),
      this.ringMat,
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    this.group.add(ring);
  }

  isActive(): boolean {
    return this.pressed;
  }

  update(dt: number, playerBox: THREE.Box3, grabbables: Grabbable[]): void {
    let on = playerBox.intersectsBox(this.trigger);
    if (!on) {
      for (const g of grabbables) {
        if (g.carried) continue;
        if (g.worldBox(tmpBox).intersectsBox(this.trigger)) {
          on = true;
          break;
        }
      }
    }
    this.pressed = on;

    const targetY = this.baseY + (on ? -0.035 : 0);
    this.group.position.y += (targetY - this.group.position.y) * Math.min(1, dt * 12);
    this.ringMat.color.lerp(on ? ACTIVE_BLUE : IDLE_BLUE, Math.min(1, dt * 10));
  }
}

/* ------------------------------------------------------------------ */
/* Door                                                                */
/* ------------------------------------------------------------------ */

export class Door {
  readonly group: THREE.Group;
  private readonly closedY: number;
  private readonly travel: number;
  private openAmount = 0;
  readonly colliderBox: THREE.Box3;
  private readonly inputs: ActivationSource[];
  private readonly lampMat: THREE.MeshBasicMaterial | null;

  constructor(
    prop: PropInstance,
    inputs: ActivationSource[],
    colliderBox: THREE.Box3,
    lampMat: THREE.MeshBasicMaterial | null = null,
  ) {
    this.group = prop.group;
    this.closedY = prop.group.position.y;
    this.travel = prop.size.y * 0.97;
    this.inputs = inputs;
    this.colliderBox = colliderBox;
    this.lampMat = lampMat;
    prop.collider.userData.component = this;
  }

  wantsOpen(): boolean {
    return this.inputs.length > 0 && this.inputs.every((i) => i.isActive());
  }

  isSolid(): boolean {
    return this.openAmount < 0.7;
  }

  isOpen(): boolean {
    return this.openAmount > 0.98;
  }

  update(dt: number, playerBox: THREE.Box3 | null = null): void {
    let dir = this.wantsOpen() ? 1 : -1;
    // Never close onto the player standing in the doorway.
    if (dir < 0 && this.openAmount > 0.4 && playerBox && playerBox.intersectsBox(this.colliderBox)) {
      dir = 0;
    }
    this.openAmount = THREE.MathUtils.clamp(this.openAmount + (dir * dt) / 1.2, 0, 1);
    // ease in/out
    const t = this.openAmount * this.openAmount * (3 - 2 * this.openAmount);
    this.group.position.y = this.closedY - t * this.travel;
    if (this.lampMat) {
      this.lampMat.color.lerp(this.wantsOpen() ? ACTIVE_BLUE : IDLE_RED, Math.min(1, dt * 8));
    }
  }
}
