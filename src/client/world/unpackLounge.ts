import type { Object3DJSON } from 'three';
import type { LoungeLayout } from './LoungeScene';

type PackedAttribute = { array: string | Float32Array; scale: number };
type PackedScene = Object3DJSON & { geometries: { data: { attributes: Record<string, PackedAttribute> } }[] };
export type LoungeAsset = { scene: PackedScene; layout: LoungeLayout };

export async function unpackLounge(url: string): Promise<{ asset: LoungeAsset; buffers: ArrayBuffer[] }> {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.body) throw new Error('Lounge asset unavailable');
  const json = response.body.pipeThrough(new DecompressionStream('gzip'));
  const asset: LoungeAsset = await new Response(json).json();
  const buffers: ArrayBuffer[] = [];
  for (const geometry of asset.scene.geometries) {
    for (const attribute of Object.values(geometry.data.attributes)) {
      const encoded = atob(attribute.array as string);
      const values = new Float32Array(encoded.length / 2);
      for (let i = 0; i < values.length; i++) {
        const pair = encoded.charCodeAt(i * 2) | (encoded.charCodeAt(i * 2 + 1) << 8);
        values[i] = (pair & 0x8000 ? pair - 0x10000 : pair) / attribute.scale;
      }
      attribute.array = values;
      buffers.push(values.buffer);
    }
  }
  return { asset, buffers };
}
