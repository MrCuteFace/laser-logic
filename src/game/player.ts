import * as THREE from "three";

export class Input {
  readonly keys = new Set<string>();
  /** Keys that went down this frame (cleared by endFrame). */
  readonly pressed = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;

  constructor() {
    window.addEventListener("keydown", (e) => {
      if (e.code === "Space") e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("mousemove", (e) => {
      if (document.pointerLockElement) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    window.addEventListener("blur", () => this.keys.clear());
  }

  consumeMouse(): { dx: number; dy: number } {
    const out = { dx: this.mouseDX, dy: this.mouseDY };
    this.mouseDX = 0;
    this.mouseDY = 0;
    return out;
  }

  endFrame(): void {
    this.pressed.clear();
  }
}

const EPS = 0.001;
const tmpBox = new THREE.Box3();

export class Player {
  /** Feet position. */
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  onGround = false;

  readonly radius = 0.32;
  readonly height = 1.75;
  readonly eyeHeight = 1.6;
  readonly stepHeight = 0.35;

  private readonly walkSpeed = 4.6;
  private readonly sprintSpeed = 7.0;
  private readonly gravity = 20;
  private readonly jumpSpeed = 7.0;
  private readonly lookSensitivity = 0.0022;

  box(out: THREE.Box3, pos: THREE.Vector3 = this.position): THREE.Box3 {
    out.min.set(pos.x - this.radius, pos.y, pos.z - this.radius);
    out.max.set(pos.x + this.radius, pos.y + this.height, pos.z + this.radius);
    return out;
  }

  update(dt: number, input: Input, colliders: THREE.Box3[], mouseLook: boolean): void {
    if (mouseLook) {
      const { dx, dy } = input.consumeMouse();
      this.yaw -= dx * this.lookSensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch - dy * this.lookSensitivity, -1.53, 1.53);
    } else {
      input.consumeMouse();
    }

    const fwd = (input.keys.has("KeyW") ? 1 : 0) - (input.keys.has("KeyS") ? 1 : 0);
    const side = (input.keys.has("KeyD") ? 1 : 0) - (input.keys.has("KeyA") ? 1 : 0);
    const speed = input.keys.has("ShiftLeft") || input.keys.has("ShiftRight") ? this.sprintSpeed : this.walkSpeed;

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // yaw = 0 faces -Z (three.js camera convention)
    const wishX = (-sin * fwd + cos * side) as number;
    const wishZ = (-cos * fwd - sin * side) as number;
    const wishLen = Math.hypot(wishX, wishZ) || 1;

    const control = this.onGround ? 12 : 3.5;
    const blend = Math.min(1, control * dt);
    this.velocity.x += ((wishX / wishLen) * speed * (fwd || side ? 1 : 0) - this.velocity.x) * blend;
    this.velocity.z += ((wishZ / wishLen) * speed * (fwd || side ? 1 : 0) - this.velocity.z) * blend;

    if (this.onGround && input.pressed.has("Space")) {
      this.velocity.y = this.jumpSpeed;
      this.onGround = false;
    }
    this.velocity.y -= this.gravity * dt;

    const wasOnGround = this.onGround;
    this.onGround = false;
    this.moveAxis("x", this.velocity.x * dt, colliders, wasOnGround);
    this.moveAxis("z", this.velocity.z * dt, colliders, wasOnGround);
    this.moveAxis("y", this.velocity.y * dt, colliders, false);
  }

  applyToCamera(camera: THREE.PerspectiveCamera): void {
    camera.position.set(this.position.x, this.position.y + this.eyeHeight, this.position.z);
    camera.rotation.order = "YXZ";
    camera.rotation.set(this.pitch, this.yaw, 0);
  }

  private canStand(pos: THREE.Vector3, colliders: THREE.Box3[]): boolean {
    this.box(tmpBox, pos);
    for (const c of colliders) if (tmpBox.intersectsBox(c)) return false;
    return true;
  }

  private moveAxis(axis: "x" | "y" | "z", delta: number, colliders: THREE.Box3[], allowStep: boolean): void {
    if (delta === 0) return;
    this.position[axis] += delta;
    for (const c of colliders) {
      this.box(tmpBox);
      if (!tmpBox.intersectsBox(c)) continue;

      if (axis !== "y" && allowStep) {
        const rise = c.max.y - this.position.y;
        if (rise > 0 && rise <= this.stepHeight) {
          const raised = this.position.clone();
          raised.y = c.max.y + EPS;
          if (this.canStand(raised, colliders)) {
            this.position.y = raised.y;
            this.onGround = true;
            continue;
          }
        }
      }

      if (axis === "y") {
        if (delta < 0) {
          this.position.y = c.max.y + EPS;
          this.onGround = true;
        } else {
          this.position.y = c.min.y - this.height - EPS;
        }
        this.velocity.y = 0;
      } else {
        if (delta > 0) this.position[axis] = c["min"][axis] - this.radius - EPS;
        else this.position[axis] = c["max"][axis] + this.radius + EPS;
        this.velocity[axis] = 0;
      }
    }
  }
}
