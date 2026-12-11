import { poolGroup, type PoolAction, type PoolState } from '../../shared/pool';
import type { Ack } from '../../shared/protocol';
import { $ } from './dom';
import type { PoolPreview } from '../world/PoolGuide';

const GROUP_LABEL = { solids: 'Trơn', stripes: 'Sọc' };

export class PoolPanel {
  private readonly panel = $('#pool-table');
  private readonly closeButton = $<HTMLButtonElement>('#pool-close');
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

  constructor(
    private readonly send: (action: PoolAction, done: (ack: Ack) => void) => void,
    private readonly onOpenChange: (open: boolean) => void,
    private readonly preview: (preview: PoolPreview) => void,
  ) {
    window.addEventListener('keydown', (event) => {
      if (this.panel.hidden) return;
      const shoot = event.code === 'Space' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (!shoot && event.key !== 'Escape' && event.code !== 'F7') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || event.isComposing) return;
      if (shoot) this.shoot();
      if (event.key === 'Escape') this.close();
    }, true);
    this.closeButton.onclick = () => this.close();
    for (const kind of ['join', 'practice', 'rematch', 'leave'] as const) {
      $(`#pool-${kind}`).onclick = () => this.act({ kind });
    }
    $('#pool-shoot').onclick = () => this.shoot();
    $('#pool-place').onclick = () => this.act({ kind: 'place', ...this.placement });
    for (const input of [this.angle, this.power, this.placeX, this.placeZ]) {
      input.oninput = () => this.updatePreview();
    }
  }

  open(): void {
    if (!this.panel.hidden) return;
    this.error.hidden = true;
    this.panel.hidden = false;
    document.body.classList.add('pool-view');
    $('#app').scrollTo(0, 0);
    $('#hud').inert = true;
    this.onOpenChange(true);
    this.render();
    this.closeButton.focus({ preventScroll: true });
  }

  close(): void {
    if (this.panel.hidden) return;
    this.panel.hidden = true;
    document.body.classList.remove('pool-view');
    $('#app').scrollTo(0, 0);
    $('#hud').inert = false;
    this.onOpenChange(false);
    this.preview(null);
    this.pending = false;
    this.requestId++;
    if (!$('#interact').hidden) $('#interact').focus({ preventScroll: true });
  }

  sync(state: PoolState | null, selfId: string | null): void {
    const rolling = this.state?.phase === 'rolling' && state?.phase === 'rolling' && this.selfId === selfId;
    this.state = state;
    this.selfId = selfId;
    if (!this.panel.hidden && !rolling) this.render();
  }

  private get radians(): number {
    return this.angle.valueAsNumber * Math.PI / 180;
  }

  private get placement(): { x: number; z: number } {
    return { x: this.placeX.valueAsNumber / 100, z: this.placeZ.valueAsNumber / 100 };
  }

  point(x: number, z: number, commit: boolean): void {
    if (this.panel.hidden || this.pending) return;
    if (this.canPlace && commit) {
      this.placeX.valueAsNumber = Math.round(x * 100);
      this.placeZ.valueAsNumber = Math.round(z * 100);
      this.act({ kind: 'place', x, z });
    } else if (this.canAim) {
      const cue = this.state!.balls[0];
      this.angle.value = (Math.atan2(z - cue.z, x - cue.x) * 180 / Math.PI).toFixed(1);
      this.updatePreview();
    }
  }

  private updatePreview(): void {
    if (this.panel.hidden) return;
    const power = this.power.valueAsNumber;
    $('#pool-force-value').textContent = `${power}%`;
    this.preview(this.canAim ? { kind: 'aim', angle: this.radians, power: power / 100 }
      : this.canPlace ? { kind: 'place', ...this.placement } : null);
  }

  private shoot(): void {
    if (!this.canAim) return;
    this.act({ kind: 'shoot', angle: this.radians, power: this.power.valueAsNumber / 100 });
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
      if (!this.panel.hidden) this.render();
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
    $('#pool-force').hidden = !this.canAim;
    this.power.disabled = this.pending;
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
    if (focused instanceof HTMLElement && this.panel.contains(focused) && focused.closest('[hidden]')) {
      this.closeButton.focus({ preventScroll: true });
    }
    this.updatePreview();
  }
}
