import * as THREE from "three";

/**
 * Holds one level's spatial indexes:
 * - collision boxes (player + dropped props resolve against these)
 * - raycast targets (laser beams and the grab ray test these meshes)
 * - grab blockers (glass: stops the grab ray / carried props, but not lasers)
 *
 * All meshes are added to `root`, so removing that group unloads the level.
 */
export class World {
  readonly root: THREE.Object3D;

  /** Immutable level geometry (walls, floors, wall-mounted props). */
  readonly staticColliders: THREE.Box3[] = [];
  /** Rebuilt every frame: grounded grabbables, closed doors. */
  dynamicColliders: THREE.Box3[] = [];
  /** Flat list of meshes for laser / grab raycasts. */
  readonly raycastTargets: THREE.Mesh[] = [];
  /** Player-solid, laser-transparent surfaces (glass). The grab ray respects these. */
  readonly grabBlockers: THREE.Mesh[] = [];

  readonly wallMat = new THREE.MeshStandardMaterial({ color: 0xdfe2e4, roughness: 0.92 });
  readonly floorMat = new THREE.MeshStandardMaterial({ color: 0xaeb4b8, roughness: 0.95 });
  readonly ceilingMat = new THREE.MeshStandardMaterial({ color: 0xeef0f1, roughness: 1.0 });
  readonly trimMat = new THREE.MeshStandardMaterial({ color: 0x5b6167, roughness: 0.8 });
  readonly glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xcfe8f2,
    roughness: 0.08,
    metalness: 0,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  constructor(root: THREE.Object3D) {
    this.root = root;
  }

  allColliders(): THREE.Box3[] {
    return this.staticColliders.concat(this.dynamicColliders);
  }

  /** Axis-aligned solid box from min/max corner coordinates. */
  solid(x1: number, x2: number, y1: number, y2: number, z1: number, z2: number, mat: THREE.Material): THREE.Mesh {
    const size = new THREE.Vector3(x2 - x1, y2 - y1, z2 - z1);
    const center = new THREE.Vector3((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), mat);
    mesh.position.copy(center);
    this.root.add(mesh);
    this.staticColliders.push(new THREE.Box3().setFromCenterAndSize(center, size));
    this.raycastTargets.push(mesh);
    return mesh;
  }

  /** Glass pane: blocks the player and the grab ray, lets lasers through. */
  glass(x1: number, x2: number, y1: number, y2: number, z1: number, z2: number): THREE.Mesh {
    const size = new THREE.Vector3(x2 - x1, y2 - y1, z2 - z1);
    const center = new THREE.Vector3((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), this.glassMat);
    mesh.position.copy(center);
    this.root.add(mesh);
    this.staticColliders.push(new THREE.Box3().setFromCenterAndSize(center, size));
    this.grabBlockers.push(mesh);
    return mesh;
  }

  /** Decorative box: rendered but neither solid nor beam-blocking. */
  decor(x1: number, x2: number, y1: number, y2: number, z1: number, z2: number, mat: THREE.Material): THREE.Mesh {
    const size = new THREE.Vector3(x2 - x1, y2 - y1, z2 - z1);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), mat);
    mesh.position.set((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
    this.root.add(mesh);
    return mesh;
  }

  /** Registers an already-positioned box as player-solid without adding a mesh. */
  registerStatic(box: THREE.Box3): void {
    this.staticColliders.push(box);
  }
}
