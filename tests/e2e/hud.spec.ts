import { expect, test } from '@playwright/test';

test('landing defers the scene and room controls fit phones, tablets and desktop', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.goto('/');
  await expect(page.locator('#create-room')).toBeVisible();
  expect(await page.evaluate(() => performance.getEntriesByType('resource')
    .some(entry => entry.name.includes('lounge.scene') || entry.name.includes('LoungeGame.ts')))).toBe(false);
  await page.click('#create-room');
  await page.fill('#join-name', 'An');
  await page.click('#join-submit');
  await expect(page.locator('#hud')).toBeVisible();
  await expect(page.locator('.layer-webgl')).toBeVisible();
  for (const width of [320, 390, 768, 820, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const chip = await page.locator('.room-chip').boundingBox();
    const queue = await page.locator('#queue-panel').boundingBox();
    const player = await page.locator('#now-playing').boundingBox();
    if (width > 760) expect(chip!.x + chip!.width).toBeLessThanOrEqual(queue!.x);
    if (width >= 1280) expect(player!.x + player!.width / 2).toBeCloseTo(width / 2);
    for (const selector of ['.room-chip', '#now-playing', '.np-actions']) {
      expect(await page.locator(selector).evaluate(el => el.scrollWidth - el.clientWidth),
        selector + ' at ' + width).toBeLessThanOrEqual(1);
    }
    if (width <= 760) {
      await page.click('[data-open="queue-panel"]');
      await expect(page.locator('#add-url')).toBeVisible();
      await page.click('[data-close="queue-panel"]');
      await expect(page.locator('#add-url')).toBeHidden();
    }
  }
});

test('chat keeps the reading position and queue reuses unchanged tracks', async ({ page }) => {
  await page.goto('/?debug');
  await page.locator('#create-room').waitFor();
  const result = await page.evaluate(() => {
    type Debug = {
      chat: { reset(history: object[]): void; add(message: object): void };
      queue: { render(items: object[]): void };
    };
    const { chat, queue } = (window as unknown as { __lounge: Debug }).__lounge;
    document.querySelector<HTMLElement>('#landing')!.hidden = true;
    document.querySelector<HTMLElement>('#hud')!.hidden = false;
    const message = (i: number) => ({ kind: 'user', id: String(i), name: 'An', text: 'Tin ' + i });
    chat.reset(Array.from({ length: 70 }, (_, i) => message(i)));
    const list = document.querySelector('#chat-list')!;
    list.scrollTop = 10;
    chat.add(message(70));
    const top = list.scrollTop;
    const track = { id: 'a', title: 'A', addedByName: 'An', source: 'youtube' };
    queue.render([track]);
    const row = document.querySelector('.queue-item');
    queue.render([{ ...track }, { ...track, id: 'b', title: 'B' }]);
    return { top, reused: !!row && row === document.querySelector('.queue-item') };
  });
  expect(result).toEqual({ top: 10, reused: true });
  await page.click('#chat-latest');
  await expect(page.locator('#chat-latest')).toBeHidden();
  await expect(page.locator('#chat-list li').last()).toBeInViewport();
});
