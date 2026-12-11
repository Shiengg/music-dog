import { POOL, POOL_COLORS, POOL_POCKETS, poolGroup, type PoolAction, type PoolState } from '../../shared/pool';
import type { Ack } from '../../shared/protocol';
import { $ } from './dom';

const SCALE = 294;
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
  private state: PoolState | null = null;
  private selfId: string | null = null;
  private pending = false;
  private requestId = 0;
  private canAim = false;
  private canPlace = false;

  constructor(private readonly send: (action: PoolAction, done: (ack: Ack) => void) => void) {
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
    this.render();
  }

  close(): void {
    this.dialog.close();
    this.pending = false;
    this.requestId++;
  }

  sync(state: PoolState | null, selfId: string | null): void {
    const rolling = this.state?.phase === 'rolling' && state?.phase === 'rolling' && this.selfId === selfId;
    this.state = state;
    this.selfId = selfId;
    if (!this.dialog.open) return;
    if (rolling) this.draw();
    else this.render();
  }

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
      this.angle.value = String(Math.round(Math.atan2(z - cue.z, x - cue.x) * 180 / Math.PI));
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

  private draw(): void {
    const { ctx, canvas, state } = this;
    const halfX = POOL.halfX * SCALE;
    const halfZ = POOL.halfZ * SCALE;
    const radius = POOL.radius * SCALE;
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
    if (this.canAim && state) {
      const cue = state.balls[0];
      const dx = Math.cos(this.radians);
      const dz = Math.sin(this.radians);
      const edgeX = Math.sign(dx) * (POOL.halfX - POOL.radius);
      const edgeZ = Math.sign(dz) * (POOL.halfZ - POOL.radius);
      let distance = Math.min(
        dx ? (edgeX - cue.x) / dx : Infinity,
        dz ? (edgeZ - cue.z) / dz : Infinity,
      );
      for (const ball of state.balls) {
        if (ball.id === 0 || ball.pocketed) continue;
        const x = ball.x - cue.x;
        const z = ball.z - cue.z;
        const along = x * dx + z * dz;
        const across = x * dz - z * dx;
        if (along <= 0 || Math.abs(across) >= 2 * POOL.radius) continue;
        const contact = along - Math.sqrt(4 * POOL.radius ** 2 - across ** 2);
        distance = Math.min(distance, Math.max(0, contact));
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(-halfX, -halfZ, halfX * 2, halfZ * 2);
      ctx.clip();
      ctx.strokeStyle = '#fffcec';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(cue.x * SCALE, cue.z * SCALE);
      ctx.lineTo((cue.x + dx * distance) * SCALE, (cue.z + dz * distance) * SCALE);
      ctx.stroke();
      ctx.restore();
    }
    for (const { id, x, z, pocketed } of state?.balls ?? []) {
      if (!pocketed) this.ball(id, x * SCALE, z * SCALE, radius);
    }
    if (this.canPlace) {
      const { x, z } = this.placement;
      ctx.globalAlpha = 0.55;
      this.ball(0, x * SCALE, z * SCALE, radius);
    }
    ctx.restore();
  }

  private ball(id: number, x: number, y: number, radius: number): void {
    const { ctx } = this;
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
