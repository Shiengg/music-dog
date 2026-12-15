import { POOL, POOL_CONTACT_RADIUS, poolGroup, type PoolAction, type PoolContact, type PoolPlayer, type PoolState } from '../../shared/pool';
import type { Ack } from '../../shared/protocol';
import { $ } from './dom';
import { setPoolBadge } from './poolBadge';
import type { PoolPreview } from '../world/PoolGuide';
import type { PoolPointAction, TablePoint } from '../world/poolAim';

const MAX_POWER = 100;
const AIM_STEP = Math.PI / 900; // 0.2° per step

const SIDES = [0, 1] as const;
const TEAM_LABEL = ['Đội 1', 'Đội 2'];

export class PoolPanel {
  private readonly panel = $('#pool-table');
  private readonly closeButton = $<HTMLButtonElement>('#pool-close');
  private readonly power = $<HTMLInputElement>('#pool-power');
  private readonly tip = $<HTMLButtonElement>('#pool-tip');
  private readonly elevation = $<HTMLInputElement>('#pool-elevation');
  private readonly powerLabel = $('#pool-force-value');
  private readonly error = $('#pool-error');
  private state: PoolState | null = null;
  private selfId: string | null = null;
  private pending = false;
  private requestId = 0;
  private canAim = false;
  private canPlace = false;
  private angle = 0;
  private contact: PoolContact = { x: 0, y: 0 };
  private placement: TablePoint | null = null;

  constructor(
    private readonly send: (action: PoolAction, done: (ack: Ack) => void) => void,
    private readonly onOpenChange: (open: boolean) => void,
    private readonly preview: (preview: PoolPreview) => void,
    private readonly moveCue: (power: number) => void,
  ) {
    window.addEventListener('keydown', (event) => {
      if (this.panel.hidden) return;
      if (this.canAim && !this.pending && !event.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey
          && event.target !== this.tip && event.target !== this.elevation && event.target !== this.power
          && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          this.nudge((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 5 : 1));
        } else {
          this.power.valueAsNumber += event.key === 'ArrowUp' ? 5 : -5;
          this.updatePower();
        }
        return;
      }
      const shoot = event.code === 'Space' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (!shoot && event.key !== 'Escape' && event.code !== 'F7') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat || event.isComposing) return;
      if (shoot) this.shoot();
      if (event.key === 'Escape') this.close();
    }, true);
    this.closeButton.onclick = () => this.close();
    for (const kind of ['join', 'practice', 'team', 'start', 'rematch', 'leave'] as const) {
      $(`#pool-${kind}`).onclick = () => this.act({ kind });
    }
    this.power.oninput = () => this.updatePower();
    $('#pool-left').onclick = () => this.nudge(-1);
    $('#pool-right').onclick = () => this.nudge(1);
    $('#pool-shoot').onclick = () => this.shoot();
    this.tip.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      this.tip.setPointerCapture(event.pointerId);
      this.pointTip(event);
    };
    this.tip.onpointermove = (event) => {
      if (this.tip.hasPointerCapture(event.pointerId)) this.pointTip(event);
    };
    this.tip.onkeydown = (event) => {
      const delta = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[event.key];
      if (event.key === 'Home') this.setTip(0, 0);
      else if (delta) this.setTip(this.contact.x + delta[0], this.contact.y + delta[1]);
      else return;
      event.preventDefault();
    };
    this.elevation.oninput = () => this.updatePreview();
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
    this.placement = null;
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

  point(x: number, z: number, action: PoolPointAction): void {
    if (this.panel.hidden || this.pending) return;
    if (this.canPlace) {
      this.placement = { x, z };
      if (action !== 'preview') this.act({ kind: 'place', x, z });
      else this.updatePreview();
    } else if (this.canAim) {
      const balls = this.state!.balls;
      const cue = balls[0];
      // Direct taps center the shot. Dragging keeps full control for cut shots.
      const target = action !== 'preview' && balls.find(ball =>
        ball.id !== 0 && !ball.pocketed && Math.hypot(x - ball.x, z - ball.z) <= POOL.radius);
      if (target) {
        x = target.x;
        z = target.z;
      }
      if (Math.hypot(x - cue.x, z - cue.z) >= POOL.radius) {
        this.angle = Math.atan2(z - cue.z, x - cue.x);
      }
      this.updatePreview();
    }
  }

  private pointTip(event: PointerEvent): void {
    const rect = this.tip.getBoundingClientRect();
    this.setTip((event.clientX - rect.left) * 2 / rect.width - 1, 1 - (event.clientY - rect.top) * 2 / rect.height);
  }

  private setTip(x: number, y: number): void {
    if (!this.canAim || this.pending) return;
    const limit = Math.max(1, Math.hypot(x, y) / POOL_CONTACT_RADIUS);
    this.contact = { x: x / limit, y: y / limit };
    this.updatePreview();
  }

  private updatePreview(): void {
    if (this.panel.hidden) return;
    const { x, y } = this.contact;
    const elevation = this.elevation.valueAsNumber;
    this.tip.style.setProperty('--tip-x', `${50 + x * 50}%`);
    this.tip.style.setProperty('--tip-y', `${50 - y * 50}%`);
    $('#pool-elevation-value').textContent = `${elevation}°`;
    this.preview(this.canAim ? { kind: 'aim', angle: this.angle, power: this.power.valueAsNumber / MAX_POWER, contact: this.contact, elevation }
      : this.canPlace && this.placement ? { kind: 'place', ...this.placement } : null);
  }

  private nudge(steps: number): void {
    if (!this.canAim || this.pending) return;
    this.angle += steps * AIM_STEP;
    this.updatePreview();
  }

  private updatePower(): void {
    this.powerLabel.textContent = this.power.value + '%';
    this.moveCue(this.power.valueAsNumber / MAX_POWER);
  }

  private shoot(): void {
    if (!this.canAim) return;
    this.act({
      kind: 'shoot', angle: this.angle, power: this.power.valueAsNumber / MAX_POWER,
      contact: this.contact, elevation: this.elevation.valueAsNumber,
    });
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

  private renderPlayers(state: PoolState | null): void {
    const score = $('#pool-score');
    if (!state) {
      score.replaceChildren();
      return;
    }
    const remaining = (player: PoolPlayer) => state.balls.filter(({ id, pocketed }) =>
      !pocketed && id !== 0 && id !== 8 && (state.practice || (player.group && poolGroup(id) === player.group)),
    ).length;
    const tag = (player: PoolPlayer, showCount: boolean) => {
      const entry = document.createElement('span');
      entry.className = 'pool-player';
      entry.classList.toggle('current', state.turn === player.id);
      entry.textContent = player.name;
      if (player.group) {
        const badge = document.createElement('span');
        badge.className = 'pool-group-badge';
        setPoolBadge(badge, player.group);
        entry.append(badge);
      }
      if (showCount && (player.group || state.practice)) entry.append(` · ${remaining(player)} bi`);
      return entry;
    };
    if (!state.teamPlay) {
      score.replaceChildren(...state.players.map((player) => tag(player, true)));
      return;
    }
    score.replaceChildren(...SIDES.map((side) => {
      const team = document.createElement('div');
      team.className = 'pool-team-score';
      const roster = state.players.filter((player) => player.side === side);
      const heading = document.createElement('strong');
      heading.textContent = roster[0]?.group ? `${TEAM_LABEL[side]} · ${remaining(roster[0])} bi` : TEAM_LABEL[side];
      team.append(heading, ...roster.map((player) => tag(player, false)));
      return team;
    }));
  }

  private render(): void {
    const focused = document.activeElement;
    const s = this.state;
    const seated = s?.players.some(({ id }) => id === this.selfId) ?? false;
    const current = s?.players.find(({ id }) => id === s.turn);
    const myTurn = s?.phase === 'aim' && s.turn === this.selfId;
    this.canPlace = myTurn && s.ballInHand;
    if (!this.canPlace) this.placement = null;
    this.canAim = myTurn && !s.ballInHand;
    if (!this.canAim) {
      this.contact = { x: 0, y: 0 };
      this.elevation.valueAsNumber = 0;
    }
    this.renderPlayers(s);
    const ready = !!s && s.players.length >= 2 && s.players.length % 2 === 0;
    let status = 'Bàn trống';
    if (s?.phase === 'waiting') {
      status = s.teamPlay ? (ready ? `${s.players.length} người · Chờ bắt đầu` : 'Cần số người chơi chẵn')
        : 'Đang chờ người chơi thứ hai';
    }
    if (s?.phase === 'rolling') status = 'Bi đang lăn…';
    if (s?.phase === 'aim') status = this.canPlace ? 'Phạm lỗi · Chạm mặt bàn để đặt bi cái'
      : this.canAim ? 'Chạm hoặc kéo để ngắm · ↶ ↷ chỉnh góc' : `Đến lượt ${current?.name ?? ''}`;
    if (s?.phase === 'finished') {
      const winner = s.players.find(({ id }) => id === s.winner);
      status = s.winnerSide !== undefined ? `${TEAM_LABEL[s.winnerSide]} thắng!`
        : winner ? `${winner.name} thắng!` : 'Ván đấu đã kết thúc';
    }
    const statusEl = $('#pool-status');
    if (statusEl.textContent !== status) statusEl.textContent = status;
    $('#pool-aim').hidden = !this.canAim;
    $('#pool-strike').hidden = !this.canAim || !s?.cueContact;
    this.tip.disabled = this.pending;
    this.elevation.disabled = this.pending;
    for (const [id, visible] of Object.entries({
      join: !!s && (s.phase === 'idle' || (s.phase === 'waiting' && !seated)),
      practice: s?.phase === 'idle',
      team: s?.phase === 'idle' && s.teamPlay !== undefined,
      start: s?.phase === 'waiting' && s.teamPlay && s.players[0]?.id === this.selfId,
      rematch: seated && s?.phase === 'finished',
      leave: seated,
    })) {
      const button = $<HTMLButtonElement>(`#pool-${id}`);
      button.hidden = !visible;
      button.disabled = this.pending || (id === 'start' && !ready);
    }
    this.power.disabled = this.pending;
    for (const id of ['left', 'right', 'shoot']) {
      $<HTMLButtonElement>('#pool-' + id).disabled = this.pending;
    }
    if (focused instanceof HTMLElement && this.panel.contains(focused) && focused.closest('[hidden]')) {
      this.closeButton.focus({ preventScroll: true });
    }
    this.updatePreview();
  }
}
