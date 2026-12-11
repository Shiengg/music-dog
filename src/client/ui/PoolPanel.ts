import { POOL, POOL_COLORS, POOL_POCKETS, poolGroup, type PoolAction, type PoolBall, type PoolState } from '../../shared/pool';
import type { Ack } from '../../shared/protocol';
import { $ } from './dom';
import { tracePoolAim } from './poolAim';

const SCALE = 294;
const BALL_RADIUS = POOL.radius * SCALE;
const SNAPSHOT_MS = 50;
const SPRITE_SIZE = 28;
const GROUP_LABEL = { solids: 'Trơn', stripes: 'Sọc' };

export class PoolPanel {
  private readonly dialog = $<HTMLDialogElement>('#pool-table');
  private readonly canvas = $<HTMLCanvasElement>('#pool-board');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly angle = $<HTMLInputElement>('#pool-angle');
  private readonly power = $<HTMLInputElement>('#pool-power');
  private readonly placeX = $<HTMLInputElement>('#pool-x');
  private readonly placeZ = $<HTMLInputElement>('#pool-z');
  private readonly error = $('#pool-error');
  private readonly background = document.createElement('canvas');
  private sprites: HTMLCanvasElement[] = [];
  private shownBalls: PoolBall[] = [];
  private sourceBalls: PoolBall[] = [];
  private blendStart = 0;
  private frame: number | null = null;
  private state: PoolState | null = null;
  private selfId: string | null = null;
  private pending = false;
  private requestId = 0;
  private canAim = false;
  private canPlace = false;

  constructor(
    private readonly send: (action: PoolAction, done: (ack: Ack) => void) => void,
    private readonly onOpenChange: (open: boolean) => void,
  ) {
    window.addEventListener('keydown', (event) => {
      if (!this.dialog.open) return;
      const shoot = event.code === 'Space' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (!shoot && event.key !== 'Escape' && event.code !== 'F7') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || event.isComposing) return;
      if (shoot) this.shoot();
      if (event.key === 'Escape') this.close();
    }, true);
    this.dialog.addEventListener('close', () => {
      if (this.dialog.open) return;
      this.stopAnimation();
      this.onOpenChange(false);
    });
    for (const kind of ['join', 'practice', 'rematch', 'leave'] as const) {
      $(`#pool-${kind}`).onclick = () => this.act({ kind });
    }
    $('#pool-shoot').onclick = () => this.shoot();
    $('#pool-place').onclick = () => this.act({ kind: 'place', ...this.placement });
    for (const input of [this.angle, this.power, this.placeX, this.placeZ]) input.oninput = () => this.draw();
    this.canvas.onpointerdown = (event) => this.point(event, true);
    this.canvas.onpointermove = (event) => {
      if (event.pointerType === 'mouse' || event.buttons === 1) this.point(event, false);
    };
  }

  open(): void {
    if (this.dialog.open) return;
    this.error.hidden = true;
    this.dialog.showModal();
    this.onOpenChange(true);
    this.prepareCanvas();
    this.showLatestPositions();
    this.render();
  }

  close(): void {
    this.dialog.close();
    this.stopAnimation();
    this.pending = false;
    this.requestId++;
  }

  sync(state: PoolState | null, selfId: string | null): void {
    const previous = this.state;
    const samePlayer = this.selfId === selfId;
    this.state = state;
    this.selfId = selfId;
    if (!this.dialog.open) return;
    if (samePlayer && previous?.phase === 'rolling' && state
        && (state.phase === 'rolling' || state.phase === 'aim' || state.phase === 'finished')) {
      this.sourceBalls = this.shownBalls.map((ball) => ({ ...ball }));
      this.blendStart = performance.now();
      this.scheduleFrame();
      if (state.phase === 'rolling') return;
    } else {
      this.stopAnimation();
      this.showLatestPositions();
    }
    this.render();
  }

  private showLatestPositions(): void {
    this.shownBalls = this.state?.balls.map((ball) => ({ ...ball })) ?? [];
  }

  private scheduleFrame(): void {
    this.frame ??= requestAnimationFrame(this.animate);
  }

  private stopAnimation(): void {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  private readonly animate = (now: number): void => {
    this.frame = null;
    if (!this.dialog.open || !this.state) return;
    const amount = Math.min(1, Math.max(0, (now - this.blendStart) / SNAPSHOT_MS));
    this.state.balls.forEach((target, i) => {
      const start = this.sourceBalls[i];
      const ball = this.shownBalls[i];
      ball.x = start.x + (target.x - start.x) * amount;
      ball.z = start.z + (target.z - start.z) * amount;
      ball.pocketed = target.pocketed && (start.pocketed || amount === 1);
    });
    this.draw();
    if (amount < 1) this.scheduleFrame();
  };

  private get radians(): number {
    return Number(this.angle.value) * Math.PI / 180;
  }

  private get placement(): { x: number; z: number } {
    return { x: Number(this.placeX.value) / 100, z: Number(this.placeZ.value) / 100 };
  }

  private point(event: PointerEvent, commit: boolean): void {
    if (this.pending || (!this.canAim && !this.canPlace)) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) * this.canvas.width / rect.width - this.canvas.width / 2) / SCALE;
    const z = ((event.clientY - rect.top) * this.canvas.height / rect.height - this.canvas.height / 2) / SCALE;
    if (this.canPlace) {
      if (!commit) return;
      this.placeX.value = String(Math.round(x * 100));
      this.placeZ.value = String(Math.round(z * 100));
      this.act({ kind: 'place', x, z });
    } else {
      const cue = this.state!.balls[0];
      this.angle.value = (Math.atan2(z - cue.z, x - cue.x) * 180 / Math.PI).toFixed(1);
      this.draw();
    }
  }

  private shoot(): void {
    if (!this.canAim) return;
    this.act({ kind: 'shoot', angle: this.radians, power: Number(this.power.value) / 100 });
  }

  private act(action: PoolAction): void {
    if (this.pending) return;
    this.error.hidden = true;
    this.pending = true;
    const requestId = ++this.requestId;
    this.render();
    this.send(action, (ack) => {
      if (requestId !== this.requestId) return;
      this.pending = false;
      this.error.hidden = ack.ok;
      if (!ack.ok) this.error.textContent = ack.error;
      if (this.dialog.open) this.render();
    });
  }

  private render(): void {
    const focused = document.activeElement;
    const s = this.state;
    const seated = s?.players.some(({ id }) => id === this.selfId) ?? false;
    const current = s?.players.find(({ id }) => id === s.turn);
    const myTurn = s?.phase === 'aim' && s.turn === this.selfId;
    this.canPlace = myTurn && s.ballInHand;
    this.canAim = myTurn && !s.ballInHand;
    const score = $('#pool-score');
    score.replaceChildren(...(s?.players ?? []).map((player) => {
      const remaining = s!.balls.filter(({ id, pocketed }) => !pocketed && id !== 0 && id !== 8
        && (s!.practice || (player.group && poolGroup(id) === player.group))).length;
      const span = document.createElement('span');
      span.textContent = s!.practice ? `${player.name} · ${remaining} bi còn lại` : player.group
        ? `${player.name} · ${GROUP_LABEL[player.group]} · ${remaining} bi` : player.name;
      span.classList.toggle('current', s?.turn === player.id);
      return span;
    }));
    let status = 'Bàn trống';
    if (s?.phase === 'waiting') status = 'Đang chờ người chơi thứ hai';
    if (s?.phase === 'rolling') status = 'Bi đang lăn…';
    if (s?.phase === 'aim') status = this.canPlace ? 'Phạm lỗi · Chạm mặt bàn để đặt bi cái'
      : this.canAim ? 'Lượt của bạn · Chọn hướng đánh trên mặt bàn' : `Đến lượt ${current?.name ?? ''}`;
    if (s?.phase === 'finished') {
      const winner = s.players.find(({ id }) => id === s.winner);
      status = winner ? `${winner.name} thắng!` : 'Ván đấu đã kết thúc';
    }
    const statusEl = $('#pool-status');
    if (statusEl.textContent !== status) statusEl.textContent = status;
    $('#pool-aim').hidden = !this.canAim;
    $('#pool-placement').hidden = !this.canPlace;
    for (const [id, visible] of Object.entries({
      join: !!s && (s.phase === 'idle' || (s.phase === 'waiting' && !seated)),
      practice: s?.phase === 'idle',
      rematch: seated && s?.phase === 'finished',
      leave: seated,
    })) {
      const button = $<HTMLButtonElement>(`#pool-${id}`);
      button.hidden = !visible;
      button.disabled = this.pending;
    }
    $<HTMLButtonElement>('#pool-shoot').disabled = this.pending;
    $<HTMLButtonElement>('#pool-place').disabled = this.pending;
    if (focused instanceof HTMLElement && this.dialog.contains(focused) && focused.closest('[hidden]')) {
      this.dialog.querySelector<HTMLButtonElement>('[autofocus]')?.focus();
    }
    this.draw();
  }

  private prepareCanvas(): void {
    if (this.background.width === this.canvas.width) return;
    this.background.width = this.canvas.width;
    this.background.height = this.canvas.height;
    const { background: canvas } = this;
    const ctx = canvas.getContext('2d')!;
    const halfX = POOL.halfX * SCALE;
    const halfZ = POOL.halfZ * SCALE;
    ctx.fillStyle = '#382820';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.fillStyle = '#143d31';
    ctx.fillRect(-halfX - 11, -halfZ - 11, (halfX + 11) * 2, (halfZ + 11) * 2);
    ctx.fillStyle = '#216f53';
    ctx.fillRect(-halfX, -halfZ, halfX * 2, halfZ * 2);
    for (const sign of [-1, 1]) {
      for (const offset of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
        ctx.fillStyle = '#c8a476';
        ctx.fillRect(halfX * offset - 2, sign * (halfZ + 20) - 2, 4, 4);
      }
    }
    for (const { x, z } of POOL_POCKETS) {
      ctx.fillStyle = '#101716';
      ctx.beginPath();
      ctx.arc(x * SCALE, z * SCALE, POOL.pocketRadius * SCALE, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    this.sprites = POOL_COLORS.map((_, id) => {
      const sprite = document.createElement('canvas');
      sprite.width = sprite.height = SPRITE_SIZE;
      this.paintBall(sprite.getContext('2d')!, id, SPRITE_SIZE / 2, SPRITE_SIZE / 2, BALL_RADIUS);
      return sprite;
    });
  }

  private draw(): void {
    if (!this.dialog.open) return;
    const { ctx, canvas, state } = this;
    ctx.drawImage(this.background, 0, 0);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    for (const { id, x, z, pocketed } of this.shownBalls) {
      if (!pocketed) this.drawBall(id, x, z);
    }
    if (this.canAim && state) this.drawAim(state.balls);
    if (this.canPlace) {
      const { x, z } = this.placement;
      ctx.globalAlpha = 0.55;
      this.drawBall(0, x, z);
    }
    ctx.restore();
  }

  private drawAim(balls: PoolBall[]): void {
    const { ctx } = this;
    const cue = balls[0];
    const { point, hit } = tracePoolAim(cue, this.radians, balls, cue.id);
    ctx.save();
    ctx.strokeStyle = '#fffcec';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    const inset = Math.min(POOL.radius, Math.hypot(point.x - cue.x, point.z - cue.z));
    ctx.moveTo((cue.x + Math.cos(this.radians) * inset) * SCALE, (cue.z + Math.sin(this.radians) * inset) * SCALE);
    ctx.lineTo(point.x * SCALE, point.z * SCALE);
    ctx.stroke();
    if (hit) {
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(point.x * SCALE, point.z * SCALE, BALL_RADIUS, 0, Math.PI * 2);
      ctx.stroke();
      const angle = Math.atan2(hit.z - point.z, hit.x - point.x);
      const travel = tracePoolAim(hit, angle, balls.filter(({ id }) => id !== cue.id), hit.id).distance;
      const length = Math.min(travel, 0.48) * SCALE;
      // Use a compact arrow on the ball when the next ball is already touching it.
      const room = length > BALL_RADIUS + 8;
      const tip = room ? length : BALL_RADIUS;
      ctx.translate(hit.x * SCALE, hit.z * SCALE);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(room ? BALL_RADIUS : -3, 0);
      ctx.lineTo(tip, 0);
      ctx.moveTo(tip - 7, -4);
      ctx.lineTo(tip, 0);
      ctx.lineTo(tip - 7, 4);
      ctx.strokeStyle = '#342516';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = '#ffdb8c';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawBall(id: number, x: number, z: number): void {
    this.ctx.drawImage(this.sprites[id], x * SCALE - SPRITE_SIZE / 2, z * SCALE - SPRITE_SIZE / 2);
  }

  private paintBall(ctx: CanvasRenderingContext2D, id: number, x: number, y: number, radius: number): void {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = id > 8 ? POOL_COLORS[0] : POOL_COLORS[id];
    ctx.shadowColor = '#0a1c16';
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 2;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    if (id > 8) {
      ctx.clip();
      ctx.fillStyle = POOL_COLORS[id];
      ctx.fillRect(x - radius, y - radius * 0.48, radius * 2, radius * 0.96);
    }
    if (id !== 0) {
      ctx.fillStyle = POOL_COLORS[0];
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = 'bold 8px system-ui';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#171717';
      ctx.fillText(String(id), x, y + 0.5);
    }
    ctx.restore();
  }
}
