import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { io } from 'socket.io-client';
import { CARD_TABLE } from '../../src/shared/cardLayout';
import type { CardTableView, TableAction } from '../../src/shared/cardTable';
import { BAR } from '../../src/shared/protocol';

type Pose = { x: number; z: number; yaw: number; pitch: number; dist: number };
async function pose(page: Page, { x, z, yaw, pitch, dist }: Pose) {
  await page.evaluate(({ x, z, yaw, pitch, dist }) => {
    type Debug = { __lounge: { game: {
      avatars: { local: { position: { x: number; z: number } } };
      yaw: number; pitch: number; dist: number;
      flushPosition(): void;
    } } };
    const { game } = (window as unknown as Debug).__lounge;
    Object.assign(game.avatars.local.position, { x, z });
    Object.assign(game, { yaw, pitch, dist });
    game.flushPosition();
  }, { x, z, yaw, pitch, dist });
}

test('the west table can be approached, played and left through the room UI', async ({ browser, baseURL }) => {
  test.setTimeout(220_000);
  const roomId = 'cards' + Date.now().toString(36);
  const context = await browser.newContext({ viewport: { width: 1152, height: 760 } });
  await context.addInitScript((id) => {
    if (!location.pathname.startsWith('/r/')) return;
    sessionStorage.setItem('lounge.created', id);
    localStorage.setItem('lounge.graphics', 'low');
    localStorage.setItem('lounge.fps', '30');
  }, roomId);
  const page = await context.newPage();
  await page.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const guest = io(baseURL!, { transports: ['websocket'], reconnection: false });
  const artifacts = process.env.CARD_TABLE_SCREENSHOTS;
  if (artifacts) await mkdir(artifacts, { recursive: true });
  const capture = async (name: string) => {
    if (artifacts) await page.screenshot({ path: artifacts + '/' + name + '.png', style: '#debug { visibility: hidden }' });
  };
  try {
    await page.goto('/r/' + roomId + '?debug', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#join-name')).toBeFocused();
    await page.locator('#join-name').fill('An');
    await page.locator('#join-submit').click();
    await expect(page.locator('#hud')).toBeVisible();
    const join = await guest.timeout(4000).emitWithAck('room:join', { roomId, name: 'Bình' });
    expect(join.ok).toBe(true);
    expect(join.data.cards.hand).toEqual([]);
    let guestView = join.data.cards as CardTableView;
    guest.on('cards:state', (state: CardTableView) => { guestView = state; });

    // The wide angle uses the normal follow camera and wall/ceiling clipping.
    if (artifacts) {
      await pose(page, { x: 0, z: -4, yaw: 0, pitch: 0.65, dist: 38 });
      await page.waitForTimeout(1800);
      await page.evaluate(() => {
        type Debug = { __lounge: { game: { camera: { fov: number; updateProjectionMatrix(): void } } } };
        const { camera } = (window as unknown as Debug).__lounge.game;
        camera.fov = 84;
        camera.updateProjectionMatrix();
      });
      const clean = await page.addStyleTag({ content: '#hud, #debug { visibility: hidden !important; }' });
      await capture('01-room-balance');
      await clean.evaluate((node) => { node.parentNode?.removeChild(node); });
      await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    }
    await pose(page, { x: CARD_TABLE.x + 4.45, z: CARD_TABLE.z + 0.9, yaw: Math.PI / 2, pitch: 0.68, dist: 6.8 });
    await expect(page.locator('#interact-label')).not.toContainText('Bàn bài');
    await page.keyboard.down('KeyW');
    try {
      await expect(page.locator('#interact-label')).toHaveText('Bàn bài ♠');
    } finally {
      await page.keyboard.up('KeyW');
    }
    // Hold the optional artwork request so the first layout is observable even on localhost.
    let resume!: () => void;
    const pending = new Promise<void>(resolve => { resume = resolve; });
    await page.route('**/PokerTable.ts*', async route => { await pending; await route.continue(); });
    await page.keyboard.press('KeyE');
    const panel = page.locator('#card-table-panel');
    await expect(panel).toBeVisible();
    const initial = await panel.boundingBox();
    resume();
    await expect(panel.locator('.pk-root')).toBeVisible();
    expect(await panel.boundingBox()).toEqual(initial);
    await expect(panel).toContainText('Đang xem');
    await expect(panel.getByRole('button', { name: 'Chia bài' })).toHaveCount(0);
    // Hold'em's table options (game, seat count, leave) live behind the top-left menu.
    await panel.getByRole('button', { name: 'Tùy chọn bàn' }).click();
    await panel.getByLabel('Số ghế').selectOption('10');
    await panel.getByRole('button', { name: 'Đổi bàn' }).click();
    await expect(panel.getByRole('button', { name: 'Ghế 10 · Ngồi' })).toBeVisible();
    for (const viewport of [{ width: 390, height: 844 }, { width: 1152, height: 760 }]) {
      await page.setViewportSize(viewport);
      await expect(panel.locator(viewport.width < 700 ? '.ct-sit' : '.pk-sit')).toHaveCount(10);
      const box = (await panel.boundingBox())!;
      expect(box.x + box.width / 2).toBeCloseTo(viewport.width / 2, 0);
      const chat = (await page.locator('#chat-panel').boundingBox())!;
      if (viewport.width < 700) {
        expect(box.y + box.height).toBeLessThanOrEqual(chat.y);
      } else {
        expect(box.y + box.height / 2).toBeCloseTo(viewport.height / 2, 0);
        expect(chat.x + chat.width).toBeLessThanOrEqual(box.x);
      }
      const seats = await panel.locator('.ct-sit, .pk-sit').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
      expect(seats).toHaveLength(10);
      for (const [i, seat] of seats.entries()) {
        expect(seats.slice(i + 1).every(other => seat.right <= other.left || other.right <= seat.left ||
          seat.bottom <= other.top || other.bottom <= seat.top)).toBe(true);
      }
    }
    if (artifacts) {
      await page.keyboard.press('Escape'); // closes the menu
      await page.keyboard.press('Escape'); // closes the table
      await pose(page, { x: CARD_TABLE.x + 3.2, z: CARD_TABLE.z + 1.4, yaw: 0.9, pitch: 0.82, dist: 6.7 });
      await page.waitForTimeout(1200);
      await capture('02-table-ten-seats');
      await page.locator('#interact').click();
      await panel.getByRole('button', { name: 'Tùy chọn bàn' }).click();
    }
    await panel.getByLabel('Số ghế').selectOption('2');
    await panel.getByRole('button', { name: 'Đổi bàn' }).click();
    await panel.getByRole('button', { name: 'Ghế 1 · Ngồi' }).click();
    await expect(panel.locator('.pk-me')).toContainText('Bạn');
    guest.emit('move', { x: CARD_TABLE.x + 3, z: CARD_TABLE.z });
    expect((await guest.timeout(4000).emitWithAck('cards:act', { type: 'sit', seat: 1 })).ok).toBe(true);
    expect((await guest.timeout(4000).emitWithAck('cards:act', { type: 'ready' })).ok).toBe(true);
    await expect(panel.getByRole('button', { name: 'Chia bài' })).toBeDisabled();
    await panel.getByRole('button', { name: 'Sẵn sàng', exact: true }).click();
    await panel.getByRole('button', { name: 'Chia bài' }).click();
    await expect(panel).toContainText('Pre-flop · Lượt của bạn');
    await expect(panel.locator('.pk-hole .pk-card')).toHaveCount(2);
    await expect.poll(() => guestView.hand.length).toBe(2);
    expect(guestView.seats.every((seat) => seat.revealed === undefined)).toBe(true);
    if (artifacts) {
      await page.waitForTimeout(950);
      await capture('03-holdem-hand');
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(panel.locator('.ct-actions')).toBeInViewport({ ratio: 1 });
    await capture('04-holdem-portrait');
    const chatPanel = page.locator('#chat-panel');
    const chatInput = page.locator('#chat-input');
    for (const viewport of [{ width: 667, height: 375 }, { width: 844, height: 390 }, { width: 1280, height: 720 }]) {
      await page.setViewportSize(viewport);
      await expect(panel.locator('.pk-expand')).toBeVisible();
      const small = (await panel.boundingBox())!;
      expect(small.x + small.width / 2).toBeCloseTo(viewport.width / 2, 0);
      const chat = (await chatPanel.boundingBox())!;
      expect(chat.x + chat.width <= small.x || small.y + small.height <= chat.y).toBe(true);
      await chatInput.click();
      await capture('compact-' + viewport.width);
      const toggle = await panel.locator('.pk-expand').elementHandle();
      const amount = await panel.locator('input.pk-amount').elementHandle();
      await panel.locator('.pk-expand').click();
      const large = (await panel.boundingBox())!;
      expect(large.width).toBeGreaterThan(small.width);
      const expandedChat = (await chatPanel.boundingBox())!;
      expect(expandedChat.x + expandedChat.width).toBeLessThanOrEqual(large.x);
      await chatInput.click();
      await capture('expanded-' + viewport.width);
      await panel.locator('.pk-expand').click();
      expect(await toggle!.evaluate(el => el.isConnected)).toBe(true);
      expect(await amount!.evaluate(el => el.isConnected)).toBe(true);
      expect(await panel.boundingBox()).toEqual(small);
    }
    await page.setViewportSize({ width: 1152, height: 760 });
    await expect(panel.locator('.pk-sliderbox')).toBeVisible();
    await expect(panel.locator('.pk-chatbox, .pk-chat-input')).toHaveCount(0);
    await chatPanel.locator('.panel-collapse').click();
    await expect(chatInput).toBeHidden();
    await page.keyboard.press('Escape'); // release focus from the collapse button
    await page.keyboard.press('Enter');
    await expect(chatInput).toBeFocused();
    await chatInput.fill('Tin nhắn từ bàn bài');
    const normalWidth = (await panel.boundingBox())!.width;
    expect(normalWidth).toBeLessThanOrEqual(692);
    await panel.getByRole('button', { name: 'Phóng to bàn' }).click();
    expect((await panel.boundingBox())!.width).toBeGreaterThan(normalWidth);
    await expect(chatInput).toHaveValue('Tin nhắn từ bàn bài');
    await chatInput.click();
    await chatInput.press('Enter');
    await expect(page.locator('#chat-list li').filter({ hasText: 'Tin nhắn từ bàn bài' })).toHaveCount(1);
    await expect(panel).not.toContainText('Tin nhắn từ bàn bài');
    await chatInput.press('Escape');
    await expect(panel).toHaveClass(/ct-expanded/);
    if (artifacts) {
      await page.waitForTimeout(450);
      await capture('03-expanded');
    }
    await page.keyboard.press('Escape');
    await expect(panel.getByRole('button', { name: 'Phóng to bàn' })).toBeVisible();
    expect((await panel.boundingBox())!.width).toBeCloseTo(normalWidth);
    await panel.getByRole('button', { name: 'Pot', exact: true }).click();
    await expect(panel.locator('input.pk-amount')).toHaveValue('6');
    await expect(panel.locator('.pk-slider')).toHaveValue('6');
    if (await panel.locator('.pk-pip').count()) {
      // Let the PiP document reuse the main window's cached font files.
      await page.unrouteAll();
      await panel.locator('.pk-pip').click();
      const floating = () => page.evaluate(() => {
        const win = window.documentPictureInPicture?.window;
        return win?.document.querySelectorAll('.pk-hole .pk-card').length ?? 0;
      });
      await expect.poll(floating).toBe(2);
      await expect.poll(() => page.evaluate(() => {
        const win = window.documentPictureInPicture!.window!;
        const label = win.document.querySelector('.pk-info-title')!;
        return win.getComputedStyle(label).fontFamily.includes('Be Vietnam Pro') &&
          Array.from(win.document.fonts).some(face => face.family.includes('Be Vietnam Pro') && face.status === 'loaded');
      })).toBe(true);
      const pipBounds = await page.evaluate(() => {
        const win = window.documentPictureInPicture!.window!;
        const table = win.document.querySelector('.pk-root')!.getBoundingClientRect();
        const stage = win.document.querySelector('.pk-stage')!.getBoundingClientRect();
        return {
          window: [win.innerWidth, win.innerHeight],
          table: [table.width, table.height],
          stage: [stage.width, stage.height],
        };
      });
      expect(pipBounds.table).toEqual(pipBounds.window);
      expect(pipBounds.stage[0]).toBeCloseTo(Math.min(pipBounds.window[0], pipBounds.window[1] * 1672 / 941), 0);
      await page.evaluate(() => window.documentPictureInPicture?.window?.close());
      await expect(panel.locator('.pk-hole .pk-card')).toHaveCount(2);
    }
    const guestMove = async (move: Extract<TableAction, { type: 'move' }>['move']) => {
      await expect.poll(() => guestView.options.actions).toContain(move.type);
      const revision = guestView.revision;
      const ack = await guest.timeout(4000).emitWithAck('cards:act', { type: 'move', revision, move });
      expect(ack.ok).toBe(true);
      await expect.poll(() => guestView.revision).toBeGreaterThan(revision);
    };
    await panel.locator('[data-focus=act-call]').click();
    await guestMove({ type: 'check' });
    await expect(panel).toContainText('Flop');
    const firstCard = await panel.locator('.pk-board .pk-card').first().elementHandle();
    await expect(panel.locator('.pk-board .pk-card:not(.pk-slot)')).toHaveCount(3);
    const limit = panel.getByLabel('Giới hạn theo');
    await expect(limit).toHaveValue('0');
    await panel.getByText('Tự xem', { exact: true }).click();
    await panel.getByRole('button', { name: 'Hủy', exact: true }).click();
    await panel.getByText('Tự xem', { exact: true }).click();
    await guestMove({ type: 'check' });
    await expect(panel).toContainText('Turn');
    expect(await firstCard!.evaluate(card => card.isConnected)).toBe(true);
    await expect(panel.locator('.pk-board .pk-card:not(.pk-slot)')).toHaveCount(4);
    await limit.fill('4');
    await panel.getByText('Tự xem / theo', { exact: true }).click();
    await guestMove({ type: 'raise', amount: 4 });
    await expect(panel).toContainText('River');
    await expect(panel.locator('.pk-pot b')).toHaveText('12');
    await expect(panel.locator('.pk-board .pk-card:not(.pk-slot)')).toHaveCount(5);
    if (artifacts) {
      await page.waitForTimeout(350);
      await capture('05-river');
    }
    await limit.fill('2');
    await panel.getByText('Tự xem / theo', { exact: true }).click();
    await guestMove({ type: 'raise', amount: 6 });
    await expect(panel).toContainText('Mức theo vượt giới hạn');
    await expect(panel.locator('[data-focus=act-call]')).toHaveText(/Theo\s*6/);
    await page.waitForTimeout(1000); // let the per-socket action bucket refill after the queued moves
    await panel.getByRole('button', { name: 'Bỏ bài', exact: true }).click();
    await expect(panel).toContainText('Kết quả');
    await expect(panel.locator('.pk-log')).toContainText('Bình +');
    // Refill two action tokens for the extra leave and rejoin.
    await page.waitForTimeout(1000);
    await panel.locator('[data-focus=leave-bar]').click();
    await expect(panel).toBeHidden();
    await page.locator('#interact').click();
    await panel.getByRole('button', { name: 'Ghế 1 · Ngồi' }).click();
    await expect(panel.locator('.pk-me .pk-plate')).toBeVisible();
    await panel.getByRole('button', { name: 'Tùy chọn bàn' }).click();
    await panel.getByLabel('Trò chơi').selectOption('xiDach');
    await panel.getByRole('button', { name: 'Đổi bàn' }).click();
    await expect(panel.locator('.ct-title')).toHaveText('Xì Dách');
    await expect(panel.locator('.ct-meta')).toHaveText('2/2 ghế');
    await expect(panel.locator('.table-cards')).toHaveCount(0);
    // Eight table actions in a row drain the server's action bucket (6 tokens, +2/s); let it refill.
    await page.waitForTimeout(1000);
    await panel.getByRole('button', { name: 'Rời ghế' }).click();
    await expect(panel).toContainText('Đang xem');
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await pose(page, { x: BAR.counterX - 3.4, z: BAR.centerZ, yaw: -Math.PI / 2, pitch: 0.58, dist: 5.5 });
    await expect(page.locator('#interact-label')).toContainText('Gọi đồ uống');
    await page.keyboard.press('KeyE');
    await expect(page.locator('#drink-menu')).toBeVisible();
    await capture('05-bar-interaction');
    expect(errors).toEqual([]);
  } finally {
    guest.disconnect();
    await context.close();
  }
});

test('ten players and a spectator receive the correct socket-scoped Hold’em views', async ({ baseURL, browser }) => {
  test.setTimeout(140_000);
  const roomId = 'ring' + Date.now().toString(36);
  const clients = Array.from({ length: 11 }, () => io(baseURL!, { transports: ['websocket'], reconnection: false }));
  const views = new Map<number, CardTableView>();
  const tokens: string[] = [];
  const artifacts = process.env.CARD_TABLE_SCREENSHOTS;
  const context = artifacts ? await browser.newContext({ viewport: { width: 1152, height: 760 } }) : null;
  const act = (i: number, action: TableAction) => clients[i].timeout(4000).emitWithAck('cards:act', action);
  try {
    for (const [i, socket] of clients.entries()) {
      const entered = await socket.timeout(4000).emitWithAck('room:join', { roomId, name: 'Seat ' + i, create: i === 0 });
      expect(entered.ok).toBe(true);
      tokens.push(entered.data.rejoinToken);
      socket.on('cards:state', (view: CardTableView) => views.set(i, view));
      socket.emit('move', { x: CARD_TABLE.x + 3, z: CARD_TABLE.z });
    }
    expect((await act(0, { type: 'configure', mode: 'poker', capacity: 10 })).ok).toBe(true);
    for (let i = 0; i < 10; i++) {
      expect((await act(i, { type: 'sit', seat: i })).ok).toBe(true);
      expect((await act(i, { type: 'ready' })).ok).toBe(true);
    }
    let observer: Page | undefined;
    if (context) {
      await context.addInitScript(() => {
        if (!location.pathname.startsWith('/r/')) return;
        localStorage.setItem('lounge.graphics', 'low');
        localStorage.setItem('lounge.fps', '30');
      });
      await context.route('https://www.youtube.com/iframe_api', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
      observer = await context.newPage();
      await observer.goto('/r/' + roomId + '?debug', { waitUntil: 'domcontentloaded' });
      await expect(observer.locator('#join-name')).toBeFocused();
      await observer.locator('#join-name').fill('Khán giả');
      await observer.locator('#join-submit').click();
      await expect(observer.locator('#hud')).toBeVisible();
      await pose(observer, { x: CARD_TABLE.x + 3.3, z: CARD_TABLE.z + 1.15, yaw: 1.12, pitch: 0.82, dist: 7.6 });
      await expect(observer.locator('#interact-label')).toHaveText('Bàn bài ♠');
    }
    expect((await act(0, { type: 'start' })).ok).toBe(true);
    await expect.poll(() => [...views.values()].filter((state) => state.active).length).toBe(11);
    const hands = [...views.values()].flatMap((state) => state.hand);
    expect(hands).toHaveLength(20);
    expect(new Set(hands).size).toBe(20);
    expect(views.get(10)?.ownSeat).toBeNull();
    expect((await act(10, { type: 'move', revision: views.get(10)!.revision, move: { type: 'fold' } })).ok).toBe(false);
    for (const [i, state] of views) {
      expect(state.seats.every((seat) => seat.revealed === undefined)).toBe(true);
      expect(state.hand.length).toBe(i === 10 ? 0 : 2);
    }
    // A disconnect is a departure: the hand folds and the seat is not held for a comeback.
    clients[9].disconnect();
    await expect.poll(() => views.get(10)?.seats[9]).toMatchObject({ id: null, folded: true });
    clients[9] = io(baseURL!, { transports: ['websocket'], reconnection: false });
    const resumed = await clients[9].timeout(4000).emitWithAck('room:join', { roomId, name: 'Seat 9', token: tokens[9] });
    expect(resumed.ok).toBe(true);
    expect(resumed.data.cards).toMatchObject({ ownSeat: null, hand: [] });
    if (observer && artifacts) {
      await observer.waitForTimeout(950);
      const metrics = await observer.evaluate(() => {
        type Debug = { __lounge: { snapshot(): { render: { avatars: number } } } };
        return (window as unknown as Debug).__lounge.snapshot().render;
      });
      expect(metrics.avatars).toBeGreaterThanOrEqual(10);
      await mkdir(artifacts, { recursive: true });
      await writeFile(artifacts + '/max-table-render.json', JSON.stringify(metrics, null, 2));
      const clean = await observer.addStyleTag({ content: '#hud, #debug { visibility: hidden !important; }' });
      await observer.screenshot({ path: artifacts + '/06-full-ring-live.png' });
      await clean.evaluate((node) => { node.parentNode?.removeChild(node); });
      await observer.locator('#interact').click();
      await observer.getByRole('button', { name: 'Phóng to bàn' }).click();
      await expect(observer.locator('.pk-seat')).toHaveCount(10);
      await observer.screenshot({ path: artifacts + '/07-full-panel.png' });
    }
  } finally {
    clients.forEach((socket) => socket.disconnect());
    await context?.close();
  }
});
