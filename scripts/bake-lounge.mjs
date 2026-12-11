import { writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const origin = process.env.LOUNGE_BAKE_ORIGIN ?? 'http://127.0.0.1:5188';
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
try {
  const page = await browser.newPage();
  await page.route('**/lounge-bake', (route) => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">',
  }));
  await page.goto(new URL('/lounge-bake', origin).href);
  const asset = await page.evaluate(async () => {
    const { serializeLounge } = await import('/scripts/bake-lounge-page.ts');
    return serializeLounge();
  });
  const { scene, layout } = JSON.parse(asset);
  for (const geometry of scene.geometries) {
    for (const attribute of Object.values(geometry.data.attributes)) {
      if (attribute.type !== 'Float32Array') throw new Error(`Unexpected attribute: ${attribute.type}`);
      let max = 0;
      for (const value of attribute.array) max = Math.max(max, Math.abs(value));
      attribute.scale = max ? 2 ** Math.floor(Math.log2(32767 / max)) : 1;
      attribute.array = Buffer.from(Int16Array.from(attribute.array, value => Math.round(value * attribute.scale)).buffer).toString('base64');
    }
  }
  const packed = gzipSync(JSON.stringify({ scene, layout }), { level: 9 });
  await writeFile(new URL('../src/client/world/lounge.scene.bin', import.meta.url), packed);
  console.log(`Prepared lounge scene (${Math.round(packed.length / 1024)} KiB).`);
} finally {
  await browser.close();
}
