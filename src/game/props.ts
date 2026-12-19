import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const loader = new GLTFLoader();
const cache = new Map<string, Promise<THREE.Group>>();

function loadModel(file: string): Promise<THREE.Group> {
  let entry = cache.get(file);
  if (!entry) {
    entry = loader.loadAsync(`${import.meta.env.BASE_URL}models/${file}`).then((gltf) => gltf.scene);
    cache.set(file, entry);
  }
  return entry;
}

export interface PropOptions {
  /** Scale so the bounding-box height equals this... */
  height?: number;
  /** ...or so the largest dimension equals this. */
  maxDim?: number;
  /** Yaw applied to the raw model before measuring, to fix generator orientation. */
  preRotateY?: number;
  /**
   * floor: group origin at bottom-center (sits on the ground).
   * wall: group origin at back-center, front facing local +Z (place on a wall
   * surface and orient with a quaternion toward the room).
   */
  mount: "floor" | "wall";
}

export interface PropInstance {
  group: THREE.Group;
  /** World-space dimensions after scaling. */
  size: THREE.Vector3;
  /** Invisible box used for laser/grab raycasts; visuals stay out of the ray tests. */
  collider: THREE.Mesh;
}

const colliderMat = new THREE.MeshBasicMaterial();

export async function createProp(file: string, opts: PropOptions): Promise<PropInstance> {
  const src = await loadModel(file);
  const model = src.clone(true);
  if (opts.preRotateY) model.rotation.y = opts.preRotateY;

  const inner = new THREE.Group();
  inner.add(model);
  const bbox = new THREE.Box3().setFromObject(inner);
  const rawSize = bbox.getSize(new THREE.Vector3());
  const scale = opts.height !== undefined
    ? opts.height / rawSize.y
    : (opts.maxDim ?? 1) / Math.max(rawSize.x, rawSize.y, rawSize.z);
  inner.scale.setScalar(scale);

  const center = bbox.getCenter(new THREE.Vector3()).multiplyScalar(scale);
  const size = rawSize.multiplyScalar(scale);

  if (opts.mount === "floor") {
    inner.position.set(-center.x, -center.y + size.y / 2, -center.z);
  } else {
    inner.position.set(-center.x, -center.y, -center.z + size.z / 2);
  }

  const group = new THREE.Group();
  group.add(inner);

  const collider = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), colliderMat);
  collider.visible = false; // three.js raycasts invisible meshes, so beams still hit it
  collider.position.set(0, opts.mount === "floor" ? size.y / 2 : 0, opts.mount === "wall" ? size.z / 2 : 0);
  group.add(collider);

  return { group, size, collider };
}
