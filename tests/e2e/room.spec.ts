import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { io } from 'socket.io-client';
import { WATCH_SOFAS, type WatchSide } from '../../src/shared/protocol';
import { fileURLToPath } from 'node:url';

const fakeYouTube = readFileSync(fileURLToPath(new URL('./fake-youtube.js', import.meta.url)), 'utf8');

type Snap = {
  state: {
    selfId: string;
    hostId: string | null;
    members: { id: string; name: string; x: number; z: number }[];
    playback: { item: { title: string } | null; startedAt: number; pausedAt: number | null; duration: number | null };
    queue: unknown[];
  } | null;
  sync: { state: string; drift: number; blocked: boolean; expected: number };
  render: { calls: number; triangles: number; avatars: number; quality: string; pixelRatio: number; shadowSize: number; fpsCap: number };
};

/** `create`: this person opens the room, as if they had pressed "Tạo phòng mới". */
async function person(
  browser: Browser,
  room: string,
  name: string,
  create = false,
  options: { hasTouch?: boolean; graphics?: 'low'; videoDuration?: number; viewport?: { width: number; height: number } } = {},
): Promise<Page> {
  const ctx = await browser.newContext({ hasTouch: options.hasTouch, viewport: options.viewport ?? { width: 1440, height: 900 } });
  if (create) await ctx.addInitScript((id) => sessionStorage.setItem('lounge.created', id), room);
  if (options.graphics) {
    await ctx.addInitScript((quality) => localStorage.setItem('lounge.graphics', quality), options.graphics);
  }
  if (options.videoDuration) {
    await ctx.addInitScript((duration) => {
      (window as Window & { __fakeYtDuration?: number }).__fakeYtDuration = duration;
    }, options.videoDuration);
  }
  await ctx.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: fakeYouTube }),
  );
  const page = await ctx.newPage();
  await page.goto(`/r/${room}?debug`);
  await page.fill('#join-name', name);
  await page.click('#join-submit');
  await expect(page.locator('#hud')).toBeVisible();
  await expect(page.locator('.layer-webgl')).toBeVisible();
  return page;
}

const snap = (p: Page) => p.evaluate(() => (window as unknown as { __lounge: { snapshot(): Snap } }).__lounge.snapshot());

test('minimal mode skips WebGL and switches views without replacing the music player', async ({ browser }) => {
  test.setTimeout(90_000);
  const room = `lite${Date.now().toString(36)}`;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript((id) => {
    localStorage.setItem('lounge.minimal', 'true');
    sessionStorage.setItem('lounge.created', id);
  }, room);
  await ctx.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: fakeYouTube }),
  );
  const page = await ctx.newPage();
  await page.goto(`/r/${room}?debug`);
  await expect(page.locator('#join-name')).toBeVisible();
  await expect(page.locator('#avatar-preview')).toBeHidden();
  await page.fill('#join-name', 'An');
  await page.click('#join-submit');
  await expect(page.locator('#turntable')).toBeVisible();
  await expect(page.locator('.layer-webgl')).toHaveCount(0);
  expect(await page.evaluate(() => performance.getEntriesByType('resource')
    .some((entry) => (entry as PerformanceResourceTiming).initiatorType === 'fetch' &&
      entry.name.includes('lounge.scene')))).toBe(false);
  await expect(page.locator('#emote-open')).toBeHidden();
  const toggle = await page.locator('#graphics-open').boundingBox();
  const invite = await page.locator('#copy-link').boundingBox();
  expect(toggle?.height).toBe(invite?.height);
  const selfId = (await snap(page)).state?.selfId;

  await page.fill('#add-url', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await page.click('#add-btn');
  await expect.poll(async () => (await snap(page)).sync.state).toBe('playing');
  await expect(page.locator('#now-playing #turntable')).toBeVisible();
  await expect(page.locator('#record-art')).toHaveAttribute('src', /dQw4w9WgXcQ/);
  await expect(page.locator('.turntable-arm')).toBeVisible();
  await expect(page.locator('#room-video')).toBeVisible();
  await expect(page.locator('#room-display > #now-playing')).toBeVisible();
  const video = await page.locator('#room-video').boundingBox();
  const controls = await page.locator('#now-playing').boundingBox();
  expect(controls!.y).toBeGreaterThanOrEqual(video!.y + video!.height);
  const player = await page.locator('.fake-yt').first().elementHandle();

  await page.click('#graphics-open');
  const sceneWorker = page.waitForEvent('worker', (worker) => worker.url().includes('loungeAsset.worker'));
  await page.uncheck('#minimal-toggle');
  await sceneWorker;
  await expect(page.locator('.layer-webgl')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('lounge.minimal'))).toBe('false');
  await page.check('#minimal-toggle');
  await page.getByRole('button', { name: 'Đóng cài đặt' }).click();
  await expect(page.locator('.layer-webgl')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('lounge.minimal'))).toBe('true');
  expect((await snap(page)).state?.selfId).toBe(selfId);
  expect(await player?.evaluate((element) => element === document.querySelector('.fake-yt'))).toBe(true);
  await expect.poll(async () => (await snap(page)).sync.state).toBe('playing');
  await expect(page.locator('#now-playing #turntable')).toBeVisible();
  await expect(page.locator('#room-display')).toHaveAttribute('data-playing', 'true');
  await page.click('#host-toggle');
  await expect(page.locator('#room-display')).not.toHaveAttribute('data-playing', 'true');
});

test('graphics settings apply in the room and keep the selected preset', async ({ browser }) => {
  const room = `gfx${Date.now().toString(36)}`;
  const page = await person(browser, room, 'An', true);
  // The bundled room stores indexed meshes. The procedural fallback merges non-indexed meshes.
  const preparedScene = await page.evaluate(() => {
    type BakedMesh = { geometry?: { index: unknown } };
    type Root = { getObjectByName(name: string): BakedMesh | undefined };
    const { game } = (window as unknown as { __lounge: { game: { lounge: { root: Root } } } }).__lounge;
    return Boolean(game.lounge.root.getObjectByName('baked')?.geometry?.index);
  });
  expect(preparedScene).toBe(true);
  const player = (await snap(page)).state?.selfId;
  await page.click('#graphics-open');
  const settings = page.getByRole('dialog', { name: 'Cài đặt đồ họa' });
  await expect(settings).toBeVisible();
  await expect(settings.getByRole('radio', { name: 'Trung bình', exact: true })).toBeChecked();
  const fps = settings.getByRole('slider', { name: 'Giới hạn FPS' });
  await expect(fps).toHaveAttribute('aria-valuetext', '60 FPS');
  await fps.press('Home');
  await expect.poll(async () => (await snap(page)).render.fpsCap).toBe(30);
  await fps.press('ArrowRight');
  await expect.poll(async () => (await snap(page)).render.fpsCap).toBe(60);
  await fps.press('End');
  await expect(fps).toHaveAttribute('aria-valuetext', '90 FPS');
  await expect.poll(async () => (await snap(page)).render.fpsCap).toBe(90);
  await settings.getByRole('radio', { name: 'Trung bình' }).check();
  await expect.poll(async () => (await snap(page)).render.shadowSize).toBe(1024);
  await settings.getByRole('radio', { name: 'Thấp', exact: true }).check();
  await expect.poll(async () => (await snap(page)).render.shadowSize).toBe(0);
  expect((await snap(page)).render.pixelRatio).toBeLessThanOrEqual(0.7);
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(page.locator('#graphics-open')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settings).toBeVisible();
  await expect(fps).toHaveAttribute('aria-valuetext', '90 FPS');
  expect((await snap(page)).render.fpsCap).toBe(90);
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  expect((await snap(page)).state?.selfId).toBe(player);
  expect(await page.evaluate(() => localStorage.getItem('lounge.graphics'))).toBe('low');
  await page.reload();
  await page.getByRole('button', { name: 'Cài đặt đồ họa' }).click();
  await expect(fps).toHaveAttribute('aria-valuetext', '90 FPS');
});

// Every person is a software-rendered 3D page: close them all so later tests are not starved of CPU.
test.afterEach(async ({ browser }) => {
  await Promise.all(browser.contexts().map((ctx) => ctx.close()));
});

test('two people share a room: presence, chat bubbles, synced YouTube playback, skip and pause', async ({ browser }) => {
  test.setTimeout(150_000); // two software-rendered contexts of the big room
  test.setTimeout(150_000); // two software-rendered contexts of the big room
  const room = `e2e${Date.now().toString(36)}`;
  const a = await person(browser, room, 'An', true);
  const b = await person(browser, room, 'Bình');

  // presence + host
  await expect(a.locator('#people-count')).toHaveText('2');
  await expect(b.locator('#people-count')).toHaveText('2');
  const sa = await snap(a);
  expect(sa.state?.hostId).toBe(sa.state?.selfId);
  expect(sa.render.avatars).toBe(2);
  await expect(a.locator('.name-tag', { hasText: 'Bình' })).toBeVisible();

  // chat: panel on both sides + bubble above the sender on the other screen
  await a.keyboard.press('Enter');
  await a.keyboard.type('Ê anh em, nghe bài này đi!');
  await a.keyboard.press('Enter');
  await expect(b.locator('#chat-list')).toContainText('Ê anh em, nghe bài này đi!');
  await expect(b.locator('.bubble.show', { hasText: 'Ê anh em' })).toBeVisible();

  // rejected link gives feedback, does not queue
  await b.fill('#add-url', 'https://example.com/song');
  await b.click('#add-btn');
  await expect(b.locator('.toast.error')).toContainText('không hợp lệ');

  // A queues two tracks: first starts for everyone, second waits
  await a.fill('#add-url', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await a.click('#add-btn');
  await expect(a.locator('#np-title')).toContainText('Never Gonna Give You Up');
  await expect(b.locator('#np-title')).toContainText('Never Gonna Give You Up');
  await a.fill('#add-url', 'https://youtu.be/9bZkp7q19f0');
  await a.click('#add-btn');
  await expect(b.locator('#queue-count')).toHaveText('1');

  // both players end up playing, aligned to the shared clock, and the duration reaches the server
  await expect.poll(async () => (await snap(a)).sync.state, { timeout: 15_000 }).toBe('playing');
  await expect.poll(async () => (await snap(b)).sync.state, { timeout: 15_000 }).toBe('playing');
  // Each player converges onto the shared server clock (drift is measured against it on each page,
  // so two pages sampled a few ms apart are still comparable).
  await expect.poll(async () => Math.abs((await snap(a)).sync.drift), { timeout: 10_000 }).toBeLessThan(0.3);
  await expect.poll(async () => Math.abs((await snap(b)).sync.drift), { timeout: 10_000 }).toBeLessThan(0.3);
  expect((await snap(a)).state?.playback.duration).toBe(40);

  // a late joiner lands mid-song at the same position
  const c = await person(browser, room, 'Chi');
  await expect.poll(async () => (await snap(c)).sync.state, { timeout: 15_000 }).toBe('playing');
  await expect.poll(async () => Math.abs((await snap(c)).sync.drift), { timeout: 10_000 }).toBeLessThan(0.3);
  expect((await snap(c)).sync.expected).toBeGreaterThan(3);
  await c.close();
  await expect(a.locator('#people-count')).toHaveText('2');

  // vote skip: B alone is not enough (needs 2 of 2), A's vote completes it... A added the track so A skips instantly.
  await b.click('#skip-btn');
  await expect(b.locator('#skip-count')).toHaveText('1/2');
  await expect(a.locator('#np-title')).toContainText('Never Gonna Give You Up');
  await a.click('#skip-btn');
  await expect(a.locator('#np-title')).toContainText('GANGNAM', { ignoreCase: true });
  await expect(b.locator('#np-title')).toContainText('GANGNAM', { ignoreCase: true });
  await expect(b.locator('#skip-count')).toHaveText('0/2');

  // host pause reaches the guest
  await expect.poll(async () => (await snap(b)).sync.state, { timeout: 15_000 }).toBe('playing');
  await a.click('#host-toggle');
  await expect.poll(async () => (await snap(b)).sync.state, { timeout: 5_000 }).toBe('paused');
  await expect(b.locator('#host-toggle')).toBeHidden(); // guest has no host controls
  await a.click('#host-toggle');
  await expect.poll(async () => (await snap(b)).sync.state, { timeout: 8_000 }).toBe('playing');

  // walking: A clicks the floor; B's copy of A's avatar follows
  type Position = { x: number; z: number };
  type W = { __lounge: { game: {
    yaw: number;
    moveTarget: unknown;
    flushPosition(): void;
    avatars: {
      local: { position: Position };
      remotes: Map<string, { avatar: { position: Position; root: { visible: boolean } } }>;
    };
  } } };
  const remotePos = (p: Page) =>
    p.evaluate(() => {
      const [r] = [...(window as unknown as W).__lounge.game.avatars.remotes.values()];
      return { x: r.avatar.position.x, z: r.avatar.position.z, visible: r.avatar.root.visible };
    });
  const before = await remotePos(b);
  await a.mouse.click(900, 560);
  const localPos = () => a.evaluate(() => {
    const p = (window as unknown as W).__lounge.game.avatars.local.position;
    return { x: p.x, z: p.z };
  });
  // Wait until A sets off, then until A has arrived (two samples apart agree), then for B's
  // interpolated copy to catch up.
  const start = await localPos();
  await expect.poll(async () => {
    const p = await localPos();
    return Math.hypot(p.x - start.x, p.z - start.z);
  }, { timeout: 5_000 }).toBeGreaterThan(0.5);
  let local = await localPos();
  await expect.poll(async () => {
    const prev = local;
    local = await localPos();
    return Math.hypot(local.x - prev.x, local.z - prev.z);
  }, { timeout: 8_000, intervals: [300] }).toBeLessThan(0.01);
  await expect.poll(async () => {
    const r = await remotePos(b);
    return Math.hypot(r.x - local.x, r.z - local.z);
  }, { timeout: 5_000 }).toBeLessThan(0.2);
  const after = await remotePos(b);
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.5);

  await b.evaluate(() => {
    const { game } = (window as unknown as W).__lounge;
    Object.assign(game.avatars.local.position, { x: 0, z: 4 });
    game.yaw = 0;
  });
  const movePeer = (z: number) => a.evaluate((nextZ) => {
    const { game } = (window as unknown as W).__lounge;
    game.moveTarget = null;
    Object.assign(game.avatars.local.position, { x: 23, z: nextZ });
    game.flushPosition();
  }, z);
  await movePeer(24);
  await expect.poll(() => remotePos(b)).toEqual({ x: 23, z: 24, visible: false });
  await movePeer(22);
  await expect.poll(() => remotePos(b)).toEqual({ x: 23, z: 22, visible: false });
  await b.evaluate(() => { (window as unknown as W).__lounge.game.yaw = Math.PI; });
  await expect.poll(() => remotePos(b)).toEqual({ x: 23, z: 22, visible: true });
});

test('each stage-side TV shares its own queue and returns viewers to the stage on standing', async ({ browser }) => {
  test.setTimeout(150_000);
  const room = `sofa${Date.now().toString(36)}`;
  const options = { graphics: 'low', videoDuration: 240, viewport: { width: 960, height: 640 } } as const;
  const a = await person(browser, room, 'An', true, options);
  const b = await person(browser, room, 'Bình', false, options);
  const add = async (page: Page, id: string, sofa: WatchSide | false) => {
    const response = await page.evaluate(({ id, sofa }) => {
      const { socket } = (window as unknown as { __lounge: {
        socket: {
          timeout(ms: number): {
            emitWithAck(event: 'queue:add', request: { url: string; sofa: WatchSide | false }): Promise<{ ok: boolean }>;
          };
        };
      } }).__lounge;
      return socket.timeout(10000).emitWithAck('queue:add', { url: `https://www.youtube.com/watch?v=${id}`, sofa });
    }, { id, sofa });
    expect(response).toMatchObject({ ok: true });
  };
  type TheaterWindow = { __lounge: { game: {
    avatars: { local: { position: { x: number; z: number } } };
    camera: { position: { x: number } };
  } } };
  const cameraX = (page: Page) => page.evaluate(() =>
    (window as unknown as TheaterWindow).__lounge.game.camera.position.x);
  const sit = async (page: Page, side: WatchSide, offset = 0) => {
    const { x, z, label } = WATCH_SOFAS[side];
    await page.evaluate((position) => {
      Object.assign((window as unknown as TheaterWindow).__lounge.game.avatars.local.position, position);
    }, { x: x + offset, z: z + 2 });
    await expect(page.locator('#interact-label')).toHaveText('Xem TV cùng nhóm');
    await page.click('#interact', { timeout: 5000 });
    await expect(page.locator('body')).toHaveClass(/\bcinema\b/);
    await expect(page.locator('#watch-session')).toBeHidden();
    await expect.poll(async () => (await snap(page)).render.fpsCap).toBe(15);
    await expect.poll(() => page.locator('.cine-mask').evaluate((mask) => Number((mask as HTMLElement).style.opacity))).toBe(1);
    expect(await cameraX(page)).toBeCloseTo(x);
    await page.click('#cinema-fab');
    await expect(page.locator('#watch-session')).toBeVisible();
    await expect(page.locator('#watch-session strong')).toHaveText(label);
  };
  await add(a, 'dQw4w9WgXcQ', false);
  await expect(b.locator('#np-title')).toContainText('Never Gonna Give You Up');
  const mainTrack = (await snap(a)).state?.playback.item?.title;
  await sit(b, 'right');
  await expect(b.locator('#np-title')).toHaveText('Chưa phát bài nào');
  await add(b, '9bZkp7q19f0', 'right');
  await expect(b.locator('#np-title')).toContainText('GANGNAM', { ignoreCase: true });
  await expect(a.locator('#np-title')).toHaveText(mainTrack!);
  await sit(a, 'right', -1.2);
  await expect(a.locator('#np-title')).toContainText('GANGNAM', { ignoreCase: true });
  await expect.poll(async () => (await snap(a)).sync.state).toBe('playing');
  await expect.poll(async () => (await snap(b)).sync.state).toBe('playing');
  expect((await snap(a)).state?.playback.startedAt).toBe((await snap(b)).state?.playback.startedAt);
  await expect.poll(async () => Math.abs((await snap(a)).sync.drift)).toBeLessThan(0.35);
  await expect.poll(async () => Math.abs((await snap(b)).sync.drift)).toBeLessThan(0.35);
  await b.click('#watch-leave', { timeout: 5000 });
  await expect(b.locator('#watch-session')).toBeHidden();
  await expect(b.locator('#np-title')).toHaveText(mainTrack!);
  await expect(a.locator('#watch-session')).toBeVisible();
  await expect(a.locator('#host-toggle')).toBeVisible();
  await sit(b, 'left');
  await expect(b.locator('#np-title')).toHaveText('Chưa phát bài nào');
  await add(b, 'dQw4w9WgXcQ', 'left');
  await expect(b.locator('#np-title')).toHaveText(mainTrack!);
  await expect(a.locator('#np-title')).toContainText('GANGNAM', { ignoreCase: true });
  await a.keyboard.press('Escape');
  await expect(a.locator('#watch-session')).toBeHidden();
  await expect(a.locator('body')).toHaveClass(/\bcinema\b/);
  await a.keyboard.press('Escape');
  await expect(a.locator('body')).not.toHaveClass(/\bcinema\b/);
  await expect(a.locator('#np-title')).toHaveText(mainTrack!);
  await a.evaluate(() => {
    Object.assign((window as unknown as TheaterWindow).__lounge.game.avatars.local.position, { x: 0, z: 15.7 });
  });
  await expect(a.locator('#interact-label')).toHaveText('Xem phim');
  await a.click('#interact', { timeout: 5000 });
  await expect(a.locator('body')).toHaveClass(/\bcinema\b/);
  await expect.poll(async () => (await snap(a)).render.fpsCap).toBe(15);
  expect(await cameraX(a)).toBeCloseTo(0);
});

test('an unknown YouTube video is rejected before it reaches the queue', async ({ browser }) => {
  const room = `e2f${Date.now().toString(36)}`;
  const a = await person(browser, room, 'An', true);
  // 'aaaaaaaaaaa' is rejected by oEmbed on the server before it ever reaches players.
  await a.fill('#add-url', 'https://youtu.be/aaaaaaaaaaa');
  await a.click('#add-btn');
  await expect(a.locator('.toast.error')).toContainText('Không tìm thấy video');
  await expect(a.locator('#np-title')).toHaveText('Chưa phát bài nào');
});

test('F7 emotes play for everyone, survive a late join, and stop when walking', async ({ browser }) => {
  // Three software-rendered (headless, no GPU) contexts of the big room: give it room to breathe.
  test.setTimeout(150_000);
  const room = `e2g${Date.now().toString(36)}`;
  const a = await person(browser, room, 'An', true);
  const b = await person(browser, room, 'Bình');
  type G = { __lounge: { game: { avatars: { local: { emote: string | null }; remotes: Map<string, { avatar: { emote: string | null } }> } } } };
  const remoteEmotes = (p: Page) =>
    p.evaluate(() => [...(window as unknown as G).__lounge.game.avatars.remotes.values()].map((r) => r.avatar.emote));

  await a.keyboard.press('F7');
  await expect(a.locator('#emote-wheel')).toBeVisible();
  await expect(a.locator('.wheel-item')).toHaveCount(8);
  await a.keyboard.press('Escape');
  await expect(a.locator('#emote-wheel')).toBeHidden();

  // F7 then 2 picks the hip-hop spin.
  await a.keyboard.press('F7');
  await a.keyboard.press('Digit2');
  await expect(a.locator('#emote-wheel')).toBeHidden();
  await expect.poll(() => remoteEmotes(b)).toEqual(['hiphop']);

  // Clicking a wheel item works too (Breakdance).
  await b.click('#emote-open');
  await b.click('.wheel-item[data-emote="breakdance"]');
  await expect.poll(() => remoteEmotes(a)).toEqual(['breakdance']);

  const c = await person(browser, room, 'Chi');
  await expect.poll(async () => (await remoteEmotes(c)).sort()).toEqual(['breakdance', 'hiphop']);

  // Walking cancels the emote for everyone.
  await a.mouse.click(900, 560);
  await expect.poll(() => a.evaluate(() => (window as unknown as G).__lounge.game.avatars.local.emote)).toBeNull();
  await expect.poll(async () => (await remoteEmotes(c)).sort()).toEqual(['breakdance', null]);
});

test('Space jumps while walking and still types a space in chat', async ({ browser }) => {
  const room = `jump${Date.now().toString(36)}`;
  const page = await person(browser, room, 'An', true);
  const avatar = () => page.evaluate(() => {
    type Avatar = { emote: string | null; position: { z: number }; rig: { position: { y: number } } };
    const { game } = (window as unknown as { __lounge: { game: { avatars: { local: Avatar } } } }).__lounge;
    const local = game.avatars.local;
    return { emote: local.emote, z: local.position.z, height: local.rig.position.y };
  });

  const chat = page.locator('#chat-input');
  await chat.fill('hello');
  await chat.press('End');
  await chat.press('Space');
  await expect(chat).toHaveValue('hello ');
  expect((await avatar()).emote).toBeNull();
  await chat.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Cài đặt đồ họa' })).toBeHidden();

  const start = (await avatar()).z;
  await page.keyboard.down('KeyW');
  try {
    await expect.poll(async () => (await avatar()).z).toBeLessThan(start - 0.15);
    await page.keyboard.down('Space');
    await expect.poll(async () => (await avatar()).height, { intervals: [40, 70, 100] }).toBeGreaterThan(0.2);
    await expect.poll(async () => (await avatar()).emote).toBeNull();
    await page.keyboard.down('Space'); // Repeated keydown while Space is held.
    expect((await avatar()).emote).toBeNull();
  } finally {
    await page.keyboard.up('Space');
    await page.keyboard.up('KeyW');
  }
});

test('third-person camera: dragging orbits without walking, clicking walks, camera stays inside the room', async ({ browser }) => {
  const room = `e2h${Date.now().toString(36)}`;
  const a = await person(browser, room, 'An', true);
  type C = { __lounge: { game: { camera: { position: { x: number; y: number; z: number } }; avatars: { local: { position: { x: number; z: number } } } } } };
  const state = () =>
    a.evaluate(() => {
      const g = (window as unknown as C).__lounge.game;
      return { cam: { ...g.camera.position }, me: { x: g.avatars.local.position.x, z: g.avatars.local.position.z } };
    });
  await a.waitForTimeout(800);
  const s0 = await state();
  // Starts behind the avatar, looking at the stage (camera has larger z than the avatar).
  expect(s0.cam.z).toBeGreaterThan(s0.me.z + 2);

  await a.mouse.move(720, 420);
  await a.mouse.down();
  await a.mouse.move(420, 420, { steps: 10 });
  await a.mouse.up();
  await a.waitForTimeout(400);
  const s1 = await state();
  expect(Math.hypot(s1.cam.x - s0.cam.x, s1.cam.z - s0.cam.z)).toBeGreaterThan(1);
  expect(Math.hypot(s1.me.x - s0.me.x, s1.me.z - s0.me.z)).toBeLessThan(0.01);

  await a.mouse.click(720, 600);
  await expect.poll(async () => {
    const s = await state();
    return Math.hypot(s.me.x - s1.me.x, s.me.z - s1.me.z);
  }).toBeGreaterThan(0.3);

  // Walk into the front-right corner: the camera must not leave the room.
  await a.evaluate(() => (window as unknown as C).__lounge.game.avatars.local.position.x = 30.5);
  await a.evaluate(() => ((window as unknown as C).__lounge.game.avatars.local.position.z = 24.5));
  await a.waitForTimeout(1200);
  const s2 = await state();
  // Room interior: x ±32, z −24…26, ceiling 24.
  expect(Math.abs(s2.cam.x)).toBeLessThan(32);
  expect(s2.cam.z).toBeLessThan(26);
  expect(s2.cam.y).toBeLessThan(24);
});

test('an old link to a room that is gone shows "closed" and leads back home to create one', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`/r/gone${Date.now().toString(36)}`);
  await expect(page.locator('#closed')).toBeVisible();
  await expect(page.locator('#join')).toBeHidden();
  await page.click('#closed-home');
  await expect(page.locator('#landing')).toBeVisible();

  // "Tạo phòng mới" still opens a fresh room, and a friend can follow the link while it is open.
  await page.click('#create-room');
  await page.fill('#join-name', 'An');
  await page.click('#join-submit');
  await expect(page.locator('#hud')).toBeVisible();
  const friend = await (await browser.newContext()).newPage();
  await friend.goto(page.url());
  await friend.fill('#join-name', 'Bình');
  await friend.click('#join-submit');
  await expect(friend.locator('#hud')).toBeVisible();
  await expect(page.locator('#people-count')).toHaveText('2');
  await ctx.close();
});

test('two players join the pool table and share an authoritative shot', async ({ browser }) => {
  const room = `pool${Date.now().toString(36)}`;
  const a = await person(browser, room, 'An', true);
  const b = await person(browser, room, 'Binh', false, { hasTouch: true, viewport: { width: 390, height: 844 } });
  type PoolWindow = { __lounge: { game: {
    avatars: { local: { position: { x: number; z: number } } };
  } } };
  for (const page of [a, b]) {
    await page.evaluate(() => {
      const { game } = (window as unknown as PoolWindow).__lounge;
      Object.assign(game.avatars.local.position, { x: 18, z: 5.55 });
    });
    await expect(page.locator('#interact-label')).toHaveText('Bi-a 8 bóng');
    if (page === b) await page.locator('#interact').click();
    else await page.keyboard.press('e');
    await expect(page.getByRole('region', { name: 'Bi-a 8 bóng' })).toBeVisible();
  }
  await a.locator('#pool-join').click();
  await expect(a.locator('#pool-status')).toHaveText('Đang chờ người chơi thứ hai');
  await b.locator('#pool-join').click();
  await expect(a.locator('#pool-shoot')).toBeVisible();
  await expect(b.locator('#pool-status')).toHaveText('Đến lượt An');
  await b.keyboard.press('Space');
  await expect(b.locator('#pool-status')).toHaveText('Đến lượt An');
  const tablePoint = (page: Page, x: number, z: number) => page.evaluate(({ x, z }) => {
    type Vector = { x: number; y: number; set(x: number, y: number, z: number): Vector; project(camera: Camera): Vector };
    type Camera = { position: { clone(): Vector } };
    const { camera } = (window as unknown as { __lounge: { game: { camera: Camera } } }).__lounge.game;
    const point = camera.position.clone().set(18 + x * 2.6, 1.28 + 0.0285 * 2.6, 3 + z * 2.6).project(camera);
    return { x: (point.x + 1) * innerWidth / 2, y: (1 - point.y) * innerHeight / 2 };
  }, { x, z });
  const observeNextShot = (page: Page) => page.evaluate(() => {
    type Shot = { kind: string; power?: number; angle?: number; elevation?: number; contact?: { x: number; y: number } };
    type Listener = (event: string, action: Shot) => void;
    type Socket = { onAnyOutgoing(listener: Listener): void; offAnyOutgoing(listener: Listener): void };
    type Observed = { poolShot?: Shot & { displayed: number }; __lounge: { socket: Socket } };
    const observed = window as unknown as Observed;
    const { socket } = observed.__lounge;
    const observe: Listener = (event, action) => {
      if (event !== 'pool:act' || action.kind !== 'shoot') return;
      const displayed = document.querySelector<HTMLInputElement>('#pool-power')!.valueAsNumber;
      observed.poolShot = { ...action, displayed };
      socket.offAnyOutgoing(observe);
    };
    socket.onAnyOutgoing(observe);
  });
  const readShot = (page: Page) => page.evaluate(() =>
    (window as unknown as { poolShot: { displayed: number; power: number; angle: number; elevation?: number; contact?: { x: number; y: number } } }).poolShot);

  await a.bringToFront();
  const backward = await tablePoint(a, -1.1, 0);
  await a.mouse.click(backward.x, backward.y);
  const power = a.getByRole('slider', { name: 'Lực đánh' });
  await expect(power).toHaveValue('75');
  await power.fill('25');
  await expect(a.locator('#pool-force-value')).toHaveText('25%');
  await a.locator('#pool-left').click();
  await a.keyboard.press('ArrowUp');
  await expect(power).toHaveValue('30');
  await a.keyboard.press('ArrowDown');
  await expect(power).toHaveValue('25');
  await observeNextShot(a);
  await a.keyboard.press('Space');
  const breakShot = await readShot(a);
  expect(breakShot.power).toBe(0.25);
  expect(breakShot.power).toBe(breakShot.displayed / 100);
  expect(Math.cos(breakShot.angle)).toBeCloseTo(-1, 4);
  await expect(b.locator('#pool-status')).toHaveText('Bi đang lăn…');
  await expect(b.locator('#pool-status')).toContainText('Chạm mặt bàn');
  const placement = await tablePoint(b, -0.65, 0);
  await b.touchscreen.tap(placement.x, placement.y);
  await expect(b.locator('#pool-shoot')).toBeVisible();
  expect(await b.locator('.layer-webgl').boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  const tip = (await b.locator('#pool-tip').boundingBox())!;
  await b.mouse.click(tip.x + tip.width * 0.7, tip.y + tip.height * 0.75);
  await b.locator('#pool-elevation').fill('48');
  await expect(b.locator('#pool-elevation-value')).toHaveText('48°');
  const target = await tablePoint(b, 0.5, 0.3);
  await observeNextShot(b);
  await b.touchscreen.tap(target.x, target.y);
  await expect(b.locator('#pool-shoot')).toBeVisible();
  await b.locator('#pool-shoot').tap();
  const nextShot = await readShot(b);
  expect(nextShot.power).toBe(nextShot.displayed / 100);
  expect(nextShot.angle * 180 / Math.PI).toBeCloseTo(14.6, 0);
  expect(nextShot.elevation).toBe(48);
  expect(nextShot.contact?.x).toBeCloseTo(0.4, 1);
  expect(nextShot.contact?.y).toBeCloseTo(-0.5, 1);
  await b.keyboard.press('Escape');
  await expect(b.locator('#pool-table')).toBeHidden();
  await expect(b.locator('#graphics-settings')).toBeHidden();
  await a.context().close();
  await b.context().close();
});

test('a team pool lobby starts only with an even roster and shows group badges', async ({ browser, baseURL }) => {
  const room = `teams${Date.now().toString(36)}`;
  const host = await person(browser, room, 'An', true);
  const guests = ['Binh', 'Chi', 'Dung'].map(() => io(baseURL, { transports: ['websocket'], reconnection: false }));
  try {
    await host.evaluate(() => {
      type PoolWindow = { __lounge: { game: { avatars: { local: { position: { x: number; z: number } } } } } };
      const { game } = (window as unknown as PoolWindow).__lounge;
      Object.assign(game.avatars.local.position, { x: 18, z: 5.55 });
    });
    await expect(host.locator('#interact-label')).toHaveText('Bi-a 8 bóng');
    await host.keyboard.press('e');
    await host.locator('#pool-team').click();
    await expect(host.locator('#pool-start')).toBeDisabled();

    for (const [i, guest] of guests.entries()) {
      const join = await guest.timeout(3000).emitWithAck('room:join', { roomId: room, name: ['Binh', 'Chi', 'Dung'][i] });
      expect(join.ok).toBe(true);
      guest.emit('move', { x: 18, z: 5.55 });
      expect((await guest.timeout(3000).emitWithAck('pool:act', { kind: 'join' })).ok).toBe(true);
      if (i === 1) await expect(host.locator('#pool-start')).toBeDisabled();
    }

    const teams = host.locator('.pool-team-score');
    await expect(teams.nth(0)).toContainText('An');
    await expect(teams.nth(0)).toContainText('Chi');
    await expect(teams.nth(1)).toContainText('Binh');
    await expect(teams.nth(1)).toContainText('Dung');
    await host.locator('#pool-start').click();
    await expect(host.locator('#pool-shoot')).toBeVisible();

    // Apply a post-pocket snapshot to check the client tags independently of the physics fixture.
    await host.evaluate(() => {
      type Roster = { players: { id: string; side: number; group: string | null }[] };
      const { __lounge: app } = window as unknown as { __lounge: {
        poolState: Roster;
        updatePool(state: Roster): void;
      } };
      app.updatePool({
        ...app.poolState,
        players: app.poolState.players.map((player) => ({ ...player, group: player.side === 0 ? 'solids' : 'stripes' })),
      });
    });
    await expect(teams.nth(0).locator('[data-pool-group="solids"]')).toHaveCount(2);
    await expect(teams.nth(1).locator('[data-pool-group="stripes"]')).toHaveCount(2);
    await host.keyboard.press('Escape');
    await expect(host.locator('.tag-row [data-pool-group="solids"]')).toHaveCount(2);
    await expect(host.locator('.tag-row [data-pool-group="stripes"]')).toHaveCount(2);
  } finally {
    for (const guest of guests) guest.disconnect();
    await host.context().close();
  }
});
