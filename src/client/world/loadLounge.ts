import { Group, ObjectLoader } from 'three';
import assetUrl from './lounge.scene.bin?url';
import { connectLounge, type LoungeBuild } from './LoungeScene';
import { unpackLounge, type LoungeAsset } from './unpackLounge';

export async function loadLounge(): Promise<LoungeBuild> {
  try {
    const { scene, layout } = await loadAsset();
    const root = await new ObjectLoader().parseAsync(scene);
    if (!(root instanceof Group)) throw new Error('Invalid lounge asset');
    return connectLounge(root, layout);
  } catch (error) {
    console.warn('Loading the prebuilt lounge failed. Generating the lounge in this browser.', error);
    const { buildLounge } = await import('./Lounge');
    return buildLounge();
  }
}

async function loadAsset(): Promise<LoungeAsset> {
  const url = new URL(assetUrl, location.href).href;
  if (typeof Worker === 'undefined') return (await unpackLounge(url)).asset;

  let worker: Worker;
  try {
    worker = new Worker(new URL('./loungeAsset.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return (await unpackLounge(url)).asset;
  }

  let deadline: number | undefined;
  try {
    return await new Promise<LoungeAsset>((resolve, reject) => {
      deadline = window.setTimeout(() => reject(new Error('Lounge worker timed out')), 12000);
      worker.onmessage = (event: MessageEvent<{ asset: LoungeAsset } | { error: string }>) => {
        if ('asset' in event.data) resolve(event.data.asset);
        else reject(new Error(event.data.error));
      };
      worker.onerror = () => reject(new Error('Lounge worker failed'));
      worker.onmessageerror = () => reject(new Error('Lounge worker sent an invalid scene'));
      worker.postMessage(url);
    });
  } finally {
    clearTimeout(deadline);
    worker.terminate();
  }
}
