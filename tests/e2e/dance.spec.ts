import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { FLOOR, type DanceState } from '../../src/shared/dance';
import { io } from 'socket.io-client';

test('dance with room music, shared scores, mobile input and returning to the lounge', async ({ page, baseURL }) => {
  const roomId = 'dance' + Date.now().toString(36);
  const captures = process.env.DANCE_SCREENSHOTS;
  await page.addInitScript(id => {
    sessionStorage.setItem('lounge.created', id);
    localStorage.setItem('lounge.graphics', 'low');
  }, roomId);
  await page.route('https://www.youtube.com/iframe_api', route => route.fulfill({
    contentType: 'text/javascript', body: readFileSync(new URL('./fake-youtube.js', import.meta.url), 'utf8'),
  }));
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => {
    if (/Shader Error|VALIDATE_STATUS/.test(msg.text())) errors.push(msg.text());
  });
  await page.goto('/r/' + roomId + '?debug');
  await expect(page.locator('#join-name')).toBeFocused();
  await page.fill('#join-name', 'An');
  await page.click('#join-submit');
  await expect(page.locator('.layer-webgl')).toBeVisible();
  await page.fill('#add-url', 'https://youtu.be/dQw4w9WgXcQ');
  await page.click('#add-btn');
  await expect(page.locator('#np-title')).toContainText('Never Gonna Give You Up');
  await page.evaluate(floor => {
    type Debug = { __lounge: { game: { avatars: { local: { position: { x: number; z: number } } }; flushPosition(): void } } };
    const { game } = (window as unknown as Debug).__lounge;
    Object.assign(game.avatars.local.position, { x: floor.x, z: floor.z + 4.5 });
    game.flushPosition();
  }, FLOOR);
  await expect(page.locator('#interact-label')).toContainText('sàn nhảy');
  await page.keyboard.press('KeyE');
  await expect(page.locator('.dance-game')).toBeVisible();
  const guest = io(baseURL!, { transports: ['websocket'], reconnection: false });
  try {
    const join = await guest.timeout(4000).emitWithAck('room:join', { roomId, name: 'Bình' });
    expect(join.ok).toBe(true);
    guest.emit('move', { x: FLOOR.x, z: FLOOR.z });
    expect((await guest.timeout(4000).emitWithAck('dance:act', { type: 'join' })).ok).toBe(true);
    await expect(page.locator('.dance-ranks li')).toHaveCount(2);
    await expect(page.locator('.dance-sequence span')).toHaveCount(4);
    const round = await page.evaluate(() => (window as unknown as { __lounge: { danceState: DanceState } }).__lounge.danceState.round!);
    for (const key of round.keys) await page.keyboard.press(['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'][key]);
    await expect(page.locator('.dance-sequence .done')).toHaveCount(4);
    const tempo = page.locator('.dance-tempo summary');
    await tempo.click();
    await page.getByRole('button', { name: /Vừa nhanh/ }).click();
    await expect(tempo).toContainText('120 → 150 BPM');
    if (captures) {
      await page.waitForTimeout(1000);
      await page.screenshot({ path: captures + '/battle.png' });
    }
    await page.evaluate(t => new Promise<void>(resolve => {
      const app = (window as unknown as { __lounge: { clock: { now(): number } } }).__lounge;
      setTimeout(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
        resolve();
      }, Math.max(0, t - app.clock.now()));
    }), round.beats[8]);
    await expect(page.locator('.dance-ranks .mine strong')).not.toHaveText('0');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('.dance-sequence .done')).toHaveCount(0);
    await expect(tempo).toContainText('Vừa nhanh · 150 BPM');
    await tempo.click();
    await expect(page.getByRole('button', { name: /Vừa nhanh/ })).toHaveAttribute('aria-pressed', 'true');
    if (captures) await page.screenshot({ path: captures + '/tempo.png' });
    await page.getByRole('button', { name: /Cao thủ/ }).click();
    await expect(tempo).toContainText('150 → 180 BPM');
    const direction = await page.locator('.dance-sequence span').first().innerText();
    await page.getByRole('button', { name: direction, exact: true }).click();
    await expect(page.locator('.dance-sequence .done')).toHaveCount(1);
    if (captures) await page.screenshot({ path: captures + '/mobile.png' });
    await page.locator('.dance-exit').click();
    await expect(page.locator('.dance-game')).toBeHidden();
    await expect(page.locator('#interact')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    guest.disconnect();
  }
});
