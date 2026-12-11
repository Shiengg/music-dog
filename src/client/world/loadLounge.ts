import { Group, ObjectLoader, type Object3DJSON } from 'three';
import assetUrl from './lounge.scene.bin?url';
import { connectLounge, type LoungeBuild, type LoungeLayout } from './LoungeScene';

type PackedAttribute = { array: string | Float32Array; scale: number };
type PackedScene = Object3DJSON & { geometries: { data: { attributes: Record<string, PackedAttribute> } }[] };

export async function loadLounge(): Promise<LoungeBuild> {
  try {
    const response = await fetch(assetUrl, { signal: AbortSignal.timeout(8000) });
    if (!response.ok || !response.body) throw new Error('Lounge asset unavailable');
    const json = response.body.pipeThrough(new DecompressionStream('gzip'));
    const { scene, layout }: { scene: PackedScene; layout: LoungeLayout } = await new Response(json).json();

    for (const geometry of scene.geometries) {
      for (const attribute of Object.values(geometry.data.attributes)) {
        const encoded = atob(attribute.array as string);
        const values = new Float32Array(encoded.length / 2);
        for (let i = 0; i < values.length; i++) {
          const pair = encoded.charCodeAt(i * 2) | (encoded.charCodeAt(i * 2 + 1) << 8);
          values[i] = (pair & 0x8000 ? pair - 0x10000 : pair) / attribute.scale;
        }
        attribute.array = values;
      }
    }

    const root = await new ObjectLoader().parseAsync(scene);
    if (!(root instanceof Group)) throw new Error('Invalid lounge asset');
    return connectLounge(root, layout);
  } catch (error) {
    console.warn('Loading the prebuilt lounge failed. Generating the lounge in this browser.', error);
    const { buildLounge } = await import('./Lounge');
    return buildLounge();
  }
}
