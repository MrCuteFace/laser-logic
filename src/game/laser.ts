import * as THREE from "three";
import type { World } from "./world";
import type { PropInstance } from "./props";
import { RedirectCube, Receiver } from "./mechanics";

const MAX_BOUNCES = 6;
const MAX_RANGE = 60;

const UP = new THREE.Vector3(0, 1, 0);
const tmpQuat = new THREE.Quaternion();
const tmpDir = new THREE.Vector3();
const tmpMid = new THREE.Vector3();

export class Emitter {
  readonly group: THREE.Group;
  private readonly size: THREE.Vector3;
  readonly collider: THREE.Mesh;

  constructor(prop: PropInstance) {
    this.group = prop.group;
    this.size = prop.size;
    this.collider = prop.collider;
    prop.collider.userData.component = this;
  }

  muzzle(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, this.size.z * 0.9);
    return this.group.localToWorld(out);
  }

  direction(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0, 1).applyQuaternion(this.group.quaternion);
    return out.normalize();
  }
}

interface BeamSegmentMeshes {
  core: THREE.Mesh;
  glow: THREE.Mesh;
}

export class LaserSystem {
  private readonly world: World;
  private readonly scene: THREE.Object3D;
  private readonly emitters: Emitter[] = [];
  private readonly receivers: Receiver[] = [];
  private readonly raycaster = new THREE.Raycaster();

  private readonly segments: BeamSegmentMeshes[] = [];
  private readonly sparks: THREE.Mesh[] = [];
  private segmentsUsed = 0;
  private sparksUsed = 0;
  /** This frame's live beam spans, for the lethality check. */
  readonly liveSegments: { a: THREE.Vector3; b: THREE.Vector3 }[] = [];

  private readonly coreMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  private readonly glowMat = new THREE.MeshBasicMaterial({
    color: 0xff5040,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly sparkMat = new THREE.MeshBasicMaterial({
    color: 0xff7060,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly coreGeo = new THREE.CylinderGeometry(0.018, 0.018, 1, 8, 1, true);
  private readonly glowGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 8, 1, true);
  private readonly sparkGeo = new THREE.SphereGeometry(0.06, 10, 10);

  constructor(world: World, scene: THREE.Object3D) {
    this.world = world;
    this.scene = scene;
  }

  addEmitter(e: Emitter): void {
    this.emitters.push(e);
  }

  addReceiver(r: Receiver): void {
    this.receivers.push(r);
  }

  update(): void {
    for (const r of this.receivers) r.powered = false;
    this.segmentsUsed = 0;
    this.sparksUsed = 0;
    this.liveSegments.length = 0;

    const origin = new THREE.Vector3();
    const dir = new THREE.Vector3();
    for (const e of this.emitters) {
      e.muzzle(origin);
      e.direction(dir);
      this.trace(origin, dir, e);
    }

    for (let i = this.segmentsUsed; i < this.segments.length; i++) {
      this.segments[i].core.visible = false;
      this.segments[i].glow.visible = false;
    }
    for (let i = this.sparksUsed; i < this.sparks.length; i++) {
      this.sparks[i].visible = false;
    }
  }

  private trace(origin: THREE.Vector3, dir: THREE.Vector3, ignore: unknown): void {
    const from = origin.clone();
    const d = dir.clone();
    let skip = ignore;

    for (let bounce = 0; bounce < MAX_BOUNCES; bounce++) {
      this.raycaster.set(from, d);
      this.raycaster.near = 0.001;
      this.raycaster.far = MAX_RANGE;
      const hits = this.raycaster.intersectObjects(this.world.raycastTargets, false);
      let hit: THREE.Intersection | null = null;
      for (const h of hits) {
        if (h.object.userData.component === skip) continue;
        if (h.distance < 0.002) continue;
        hit = h;
        break;
      }

      const end = hit ? hit.point : from.clone().addScaledVector(d, MAX_RANGE);
      this.drawSegment(from, end);
      if (!hit) return;

      const comp = hit.object.userData.component;
      if (comp instanceof RedirectCube && !comp.carried) {
        // NOTE: drawSegment reuses tmpDir internally, so compute the new
        // direction straight into `d` (after drawing the connector segment).
        const center = comp.beamCenter(new THREE.Vector3());
        this.drawSegment(end, center); // continue visually through the surface to the center
        from.copy(center);
        comp.outputDir(d);
        skip = comp;
        continue;
      }
      if (comp instanceof Receiver) {
        comp.powered = true;
      }
      this.drawSpark(end);
      return;
    }
  }

  private drawSegment(a: THREE.Vector3, b: THREE.Vector3): void {
    let seg = this.segments[this.segmentsUsed];
    if (!seg) {
      seg = {
        core: new THREE.Mesh(this.coreGeo, this.coreMat),
        glow: new THREE.Mesh(this.glowGeo, this.glowMat),
      };
      this.scene.add(seg.core, seg.glow);
      this.segments.push(seg);
    }
    this.segmentsUsed++;
    this.liveSegments.push({ a: a.clone(), b: b.clone() });

    const len = a.distanceTo(b);
    tmpMid.addVectors(a, b).multiplyScalar(0.5);
    tmpDir.subVectors(b, a).normalize();
    tmpQuat.setFromUnitVectors(UP, tmpDir);
    for (const mesh of [seg.core, seg.glow]) {
      mesh.visible = len > 0.01;
      mesh.position.copy(tmpMid);
      mesh.quaternion.copy(tmpQuat);
      mesh.scale.set(1, Math.max(len, 0.01), 1);
    }
  }

  private drawSpark(at: THREE.Vector3): void {
    let spark = this.sparks[this.sparksUsed];
    if (!spark) {
      spark = new THREE.Mesh(this.sparkGeo, this.sparkMat);
      this.scene.add(spark);
      this.sparks.push(spark);
    }
    this.sparksUsed++;
    spark.visible = true;
    spark.position.copy(at);
    spark.scale.setScalar(0.9 + Math.random() * 0.35);
  }
}
