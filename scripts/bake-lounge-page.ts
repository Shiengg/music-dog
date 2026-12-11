import { BufferGeometry, Mesh, Texture, type Object3DJSON } from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildLounge } from '../src/client/world/Lounge';

export function serializeLounge() {
  const { root, colliders, stageColliders, seats } = buildLounge();
  const geometries = new Map<BufferGeometry, BufferGeometry>();
  const images = new Map<string, HTMLCanvasElement>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const original = object.geometry;
    let baked = geometries.get(original);
    if (!baked) {
      // Flatten constructor-based geometry so rotated and rounded primitives retain their vertices.
      baked = mergeVertices(new BufferGeometry().copy(original), 0.0001);
      baked.computeBoundingSphere();
      geometries.set(original, baked);
    }
    object.geometry = baked;
    for (const material of [object.material].flat()) {
      for (const value of Object.values(material)) {
        if (value instanceof Texture && value.image instanceof HTMLCanvasElement) {
          images.set(value.source.uuid, value.image);
        }
      }
    }
  });
  const scene = root.toJSON() as Object3DJSON & { images?: { uuid: string; url: unknown }[] };
  for (const image of scene.images ?? []) {
    const canvas = images.get(image.uuid);
    if (canvas) image.url = canvas.toDataURL('image/webp', 0.94);
  }
  const ids = new Map<string, string>();
  return JSON.stringify({ scene, layout: { colliders, stageColliders, seats } }, (_key, value) => {
    if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) return value;
    if (!ids.has(value)) ids.set(value, `00000000-0000-0000-0000-${String(ids.size + 1).padStart(12, '0')}`);
    return ids.get(value);
  });
}
