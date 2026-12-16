import type { DanceAction, DanceState } from '../shared/dance';
import { DancePanel } from './ui/DancePanel';
import type { CardTableView } from '../shared/cardTable';
import { CardTablePanel } from './ui/CardTablePanel';
import {
  ACCESS_MODES,
  FIGHT,
  LIMITS,
  MAX_AUDIO_UPLOAD_BYTES,
  atBar,
  DRINKS,
  REACTIONS,
  type AccessMode,
  type AccessRequest,
  type Ack,
  type DrinkId,
  AVATAR_COLORS,
  DJ_FX,
  onStage,
  type KickVote,
  type Member,
  type Playback,
  type PlaylistAdded,
  type QueueItem,
  type RoomSnapshot,
  type SearchHit,
  type Votes,
  WATCH_SOFAS,
  type WatchMedia,
  type WatchSide,
  type WatchStatus,
} from '../shared/protocol';
import type { LoungeGame, FrameRate, GraphicsQuality } from './game/LoungeGame';
import { setSfxVolume, unlockAudio } from './media/audio';
import { VoiceChat } from './media/VoiceChat';
import { SyncEngine } from './media/SyncEngine';
import { ClockSync } from './net/ClockSync';
import { connectSocket } from './net/Socket';
import { ChatPanel } from './ui/ChatPanel';
import { EmoteWheel } from './ui/EmoteWheel';
import { $, toast } from './ui/dom';
import { JoinGate, type Profile } from './ui/JoinGate';
import type { PoolState } from '../shared/pool';
import { PoolPanel } from './ui/PoolPanel';
import { Landing } from './ui/Landing';
import { NowPlaying } from './ui/NowPlaying';
import { MiniPlayer } from './ui/MiniPlayer';
import { QueuePanel } from './ui/QueuePanel';
import { StageVideo } from './world/StageVideo';
import type { LoungeBuild } from './world/LoungeScene';

type RoomState = {
  roomId: string;
  selfId: string;
  hostId: string | null;
  members: Member[];
  queue: QueueItem[];
  playback: Playback;
  votes: Votes;
  djId: string | null;
  kick: KickVote | null;
  mixSec: number;
  access: AccessMode;
  rejoinToken: string;
};

const COLLAPSE_KEY = 'lounge.collapsed';
const MINIMAL_KEY = 'lounge.minimal';
/** Set only when the user picks a preset; the game never changes it. */
const GRAPHICS_KEY = 'lounge.graphics';
/** The preset the game stepped down to on its own on a slow device (used until the user picks one). */
const AUTO_GRAPHICS_KEY = 'lounge.graphics.auto';
const GRAPHICS_NAMES: Record<GraphicsQuality, string> = { low: 'Thấp', medium: 'Trung bình', high: 'Cao' };
const FPS_KEY = 'lounge.fps';
const FRAME_RATES = [30, 60, 90] as const satisfies readonly FrameRate[];
/** sessionStorage: the room this tab created with "Tạo phòng mới" and may open. */
const CREATED_KEY = 'lounge.created';

export class App {
  private readonly socket = connectSocket();
  private cardState: CardTableView | null = null;
  private readonly cardPanel = new CardTablePanel((action, done) => {
    this.socket.timeout(4000).emit('cards:act', action, (error, result) => {
      done(error ? { ok: false, error: 'Mất kết nối với bàn bài' } : result);
    });
  }, (text) => void this.sendChat(text), (expanded) => {
    if (this.lounge) this.lounge.pokerExpanded = expanded;
  });
  private poolState: PoolState | null = null;
  private readonly poolPanel = new PoolPanel((action, done) => {
    this.socket.timeout(4000).emit('pool:act', action, (error, result) => {
      done(error ? { ok: false, error: 'Mất kết nối với bàn bi-a' } : result);
    });
  }, (open) => this.lounge?.setPoolFocused(open),
  (preview) => this.lounge?.pool.setPreview(preview),
  (power) => this.lounge?.pool.setPower(power));
  private readonly clock = new ClockSync(this.socket);
  private danceState: DanceState | null = null;
  private readonly dancePanel = new DancePanel(() => this.clock.now(), action => this.danceAction(action));
  private readonly sync: SyncEngine;
  private readonly video: StageVideo;
  private lounge: LoungeGame | null = null;
  private loungeLoad: Promise<LoungeBuild> | null = null;
  private viewRequest = 0;
  private minimal = localStorage.getItem(MINIMAL_KEY) === 'true';
  private graphics = savedGraphics(localStorage.getItem(GRAPHICS_KEY) ?? localStorage.getItem(AUTO_GRAPHICS_KEY));
  /** A "this device is slow" tip was already shown this session. */
  private slowTipShown = false;
  private frameRate = savedFrameRate(localStorage.getItem(FPS_KEY)) ?? (this.graphics === 'low' ? 30 : 60);
  private stageItem: QueueItem | null = null;
  private mainItem: QueueItem | null = null;
  private watchingSofa: WatchSide | null = null;
  private sofaController: string | null = null;
  private watchStatus: WatchStatus = { viewers: 0, item: null };
  private readonly landing: Landing;
  private readonly gate = new JoinGate();
  private readonly chat: ChatPanel;
  private readonly queue: QueuePanel;
  private readonly np: NowPlaying;
  private readonly wheel: EmoteWheel;
  private readonly voice: VoiceChat;
  private readonly mini: MiniPlayer;
  /** Password typed at the door (locked rooms), resent on reconnect. */
  private password = '';
  /** Knocking on an approve-mode room: what to resend once the host says yes. */
  private waiting: { roomId: string; profile: Profile } | null = null;
  private chatUnread = 0;
  private readonly reactTimes: number[] = [];
  private lastStorm = 0;
  /** AutoMix: the stage keeps showing the outgoing track until the new one starts. */
  private screenTimer: ReturnType<typeof setTimeout> | null = null;
  private voiceFrame = 0;
  private nextVoiceUpdate = 0;
  private readonly updateSpatialVoice = (now: number) => {
    if (now >= this.nextVoiceUpdate) {
      this.nextVoiceUpdate = now + 50;
      this.updateVoice();
    }
    this.voiceFrame = requestAnimationFrame(this.updateSpatialVoice);
  };
  private kickedOut = false;
  /** When the socket last dropped (for reopening the room after a server restart). */
  private disconnectedAt = 0;
  private karaokeHinted = false;
  private state: RoomState | null = null;
  private profile: Profile | null = null;
  private clockReady: Promise<void> | null = null;
  private readonly debug = new URLSearchParams(location.search).has('debug');

  constructor() {
    this.sync = new SyncEngine(this.clock, $('#sc-host'));
    this.video = new StageVideo($('#room-video'), this.sync.screenElement);
    $('#interact').addEventListener('click', () => this.game?.interact());
    $('#punch-btn').addEventListener('click', () => this.game?.punch());
    $('#jump-btn').addEventListener('click', () => this.game?.jump());
    $('#watch-leave').addEventListener('click', () => {
      if (!this.game?.leaveWatchSeat()) this.socket.emit('watch:leave');
    });
    this.voice = new VoiceChat((to, data) => this.socket.emit('rtc:signal', { to, data }));
    this.mini = new MiniPlayer({
      voteSkip: () => this.socket.emit('skip:vote', this.watchTarget),
      togglePause: () => this.socket.emit(this.state?.playback.pausedAt !== null ? 'host:resume' : 'host:pause', this.watchTarget),
      skip: () => this.socket.emit('host:skip', this.watchTarget),
      mixNow: () => this.mixNow(),
      volume: (v) => this.np.setVolume(v),
      now: () => this.clock.now(),
    });
    this.voice.onSpeaking = (id, on) => {
      this.game?.avatars.byId(id)?.setSpeaking(on);
      if (id === this.state?.selfId) $('#mic-btn').classList.toggle('speaking', on);
    };

    this.landing = new Landing((id, created) => {
      if (created) sessionStorage.setItem(CREATED_KEY, id);
      history.pushState(null, '', `/r/${id}`);
      void this.setMinimal(this.minimal);
      this.route();
    });
    this.chat = new ChatPanel((text) => this.sendChat(text), () => {
      if (this.isCollapsed('chat-panel')) this.setCollapsed('chat-panel', false);
      if (matchMedia('(max-width: 760px)').matches && !document.querySelector('#card-table-panel[data-mode="poker"]:not([hidden])')) {
        $('#chat-panel').classList.add('open');
      }
    });
    this.queue = new QueuePanel(
      (url) => this.addTrack(url),
      (itemId) => this.socket.emit('queue:remove', { itemId, sofa: this.watchTarget }),
      (itemId) => this.socket.emit('queue:promote', { itemId, sofa: this.watchTarget }),
      (q) => this.searchTracks(q),
      (batchId) => this.socket.emit('queue:removeBatch', { batchId, sofa: this.watchTarget }),
    );
    this.wireAudioUpload();
    this.np = new NowPlaying({
      voteSkip: () => this.socket.emit('skip:vote', this.watchTarget),
      togglePause: () => this.socket.emit(this.state?.playback.pausedAt !== null ? 'host:resume' : 'host:pause', this.watchTarget),
      seek: (sec) => this.socket.emit('host:seek', { sec, sofa: this.watchTarget }),
      volume: (v) => {
        this.sync.setVolume(v);
        setSfxVolume(v);
      },
    });
    this.sync.setVolume(this.np.currentVolume());
    setSfxVolume(this.np.currentVolume());
    this.wheel = new EmoteWheel(
      (id) => this.game?.playEmote(id),
      () => this.state !== null && !this.minimal && !$<HTMLDialogElement>('#graphics-settings').open,
    );

    this.wireSocket();
    this.wireSync();
    this.wireHud();
    localStorage.setItem(FPS_KEY, String(this.frameRate));
    this.syncGraphicsSettings();
    void this.setMinimal(this.minimal);
    window.addEventListener('popstate', () => location.reload());
    setInterval(() => this.tickUi(), 250);
    this.route();

    if (this.debug) (window as unknown as { __lounge: unknown }).__lounge = this;
  }

  private get watchTarget(): WatchSide | false {
    return this.watchingSofa ?? false;
  }

  private get game(): LoungeGame | null {
    return this.minimal ? null : this.lounge;
  }

  private createLounge(lounge: LoungeBuild, Game: typeof LoungeGame): LoungeGame {
    const game = new Game($('#stage-host'), this.video, {
      onLocalMove: (x, z) => {
        const self = this.state?.members.find((member) => member.id === this.state?.selfId);
        if (self) Object.assign(self, { x, z });
        this.socket.emit('move', { x, z, t: Math.round(this.clock.now()) });
      },
      onLocalEmote: (id) => {
        this.socket.emit('emote', id);
        this.wheel?.setActive(id === 'sit' ? null : id);
      },
      onPrompt: (label, canPunch, canJump) => {
        const btn = $('#interact');
        btn.hidden = !label;
        if (label) $('#interact-label').textContent = label;
        $('#punch-btn').hidden = !canPunch;
        $('#jump-btn').hidden = !canJump;
      },
      onPunch: (dir) => {
        this.socket.emit('punch', { dir });
        $('#punch-btn').animate([{ opacity: 0.4 }, { opacity: 1 }], FIGHT.cooldownMs);
      },
      onJump: () => this.socket.emit('jump'),
      onDjClaim: () => this.socket.emit('dj:claim'),
      onDjLeave: () => this.socket.emit('dj:leave'),
      onBarMenu: () => this.openDrinkMenu(),
      onDance: () => {
        this.wheel.close();
        this.cardPanel.close();
        this.poolPanel.close();
        this.danceAction({ type: 'join' });
      },
      onCardMenu: () => {
        this.wheel.close();
        this.poolPanel.close();
        $('#drink-menu').hidden = true;
        this.cardPanel.open();
      },
      onPoolMenu: () => {
        this.cardPanel.close();
        this.wheel.close();
        $('#drink-menu').hidden = true;
        this.poolPanel.open();
      },
      onPoolPoint: (x, z, action) => this.poolPanel.point(x, z, action),
      onCheers: () => this.socket.emit('cheers'),
      onCinema: (on) => this.setCinema(on),
      onStruggling: () => this.lowerGraphics(),
    }, lounge, this.graphics, this.frameRate);
    game.pool.setState(this.poolState);
    game.avatars.setPoolGroups(this.poolState?.players ?? []);
    game.avatars.serverNow = () => this.clock.now();
    return game;
  }

  /**
   * The room stays too slow at the current preset's lowest resolution. Step down to the next preset,
   * unless the user picked this one: then only suggest it (once per session).
   */
  private lowerGraphics(): void {
    const lower: GraphicsQuality | null = this.graphics === 'high' ? 'medium' : this.graphics === 'medium' ? 'low' : null;
    if (lower && !localStorage.getItem(GRAPHICS_KEY)) {
      this.graphics = lower;
      localStorage.setItem(AUTO_GRAPHICS_KEY, lower);
      this.lounge?.setQuality(lower);
      this.syncGraphicsSettings();
      toast(`Máy hơi chậm nên đồ họa đã tự giảm xuống mức ${GRAPHICS_NAMES[lower]} cho mượt. Đổi lại trong ⚙.`, 'info', 7000);
      return;
    }
    if (this.slowTipShown) return;
    this.slowTipShown = true;
    toast(lower
      ? `Phòng đang chạy hơi chậm. Chọn đồ họa ${GRAPHICS_NAMES[lower]} trong ⚙ để mượt hơn.`
      : 'Phòng đang chạy hơi chậm. Bật Chế độ gọn nhẹ trong ⚙ để mượt hơn.', 'info', 7000);
  }

  private async setMinimal(minimal: boolean): Promise<void> {
    const request = ++this.viewRequest;
    if (!minimal && !this.lounge && this.roomFromPath()) {
      try {
        this.loungeLoad ??= import('./world/loadLounge').then(({ loadLounge }) => loadLounge());
        const [lounge, { LoungeGame }] = await Promise.all([this.loungeLoad, import('./game/LoungeGame')]);
        if (request !== this.viewRequest) return;
        this.lounge = this.createLounge(lounge, LoungeGame);
      } catch {
        if (request !== this.viewRequest) return;
        this.loungeLoad = null;
        minimal = true;
        toast('Thiết bị này không mở được phòng 3D. Đã bật chế độ gọn nhẹ.', 'info');
      }
    }
    this.minimal = minimal;
    localStorage.setItem(MINIMAL_KEY, String(minimal));
    $('#app').classList.toggle('minimal', minimal);
    $('#stage-host').hidden = minimal;
    this.syncGraphicsSettings();
    this.gate.setMinimal(minimal);

    cancelAnimationFrame(this.voiceFrame);
    if (minimal) {
      this.lounge?.suspend();
      this.wheel.close();
      $('#drink-menu').hidden = true;
    } else if (this.lounge) {
      const s = this.state;
      this.lounge.inputEnabled = !!s;
      if (s) {
        const self = s.members.find((m) => m.id === s.selfId);
        if (self) this.lounge.setSelf(self);
        this.lounge.avatars.sync(s.members, s.hostId);
        this.lounge.setDj(s.djId);
        this.lounge.setCardTable(this.cardState);
        this.lounge.setDance(this.danceState, s.selfId);
      }
      this.refreshWatchScreens();
      this.lounge.setItem(this.stageItem);
      this.lounge.start();
      this.voiceFrame = requestAnimationFrame(this.updateSpatialVoice);
    }
    this.updateCheersButton();
    this.renderRoomDisplay();
  }

  private syncGraphicsSettings(): void {
    document.body.dataset.graphics = this.graphics;
    $<HTMLInputElement>('#minimal-toggle').checked = this.minimal;
    $<HTMLInputElement>(`#graphics-quality input[value="${this.graphics}"]`).checked = true;
    this.syncFrameRateControl();
  }

  private syncFrameRateControl(): void {
    const slider = $<HTMLInputElement>('#graphics-fps');
    slider.valueAsNumber = FRAME_RATES.indexOf(this.frameRate);
    const label = `${this.frameRate} FPS`;
    slider.setAttribute('aria-valuetext', label);
    $('#graphics-fps-value').textContent = label;
  }

  // ---------- routing ----------

  private roomFromPath(): string | null {
    const m = location.pathname.match(/^\/r\/([A-Za-z0-9_-]{4,32})\/?$/);
    return m ? m[1] : null;
  }

  private route(): void {
    const roomId = this.roomFromPath();
    if (!roomId) {
      this.landing.show(true);
      return;
    }
    this.landing.show(false);
    this.gate.show(roomId, (profile) => this.join(roomId, profile));
    // An old link: say so right away instead of after picking a character.
    if (!this.isCreating(roomId)) {
      this.socket.emit('room:check', roomId, (open) => {
        if (!open && !this.state && this.roomFromPath() === roomId) this.showClosed(roomId);
      });
    }
  }

  /** This tab just made the room with "Tạo phòng mới" and has not entered it yet. */
  private isCreating(roomId: string): boolean {
    return sessionStorage.getItem(CREATED_KEY) === roomId;
  }

  private showClosed(roomId: string): void {
    this.waiting = null;
    this.exitRoom();
    this.gate.hide();
    $('#closed-code').textContent = roomId;
    $('#closed').hidden = false;
  }

  /** Leave the room UI for good (kicked, or the room is gone); no more automatic rejoins. */
  private exitRoom(): void {
    this.kickedOut = true;
    this.state = null;
    this.poolPanel.close();
    this.updatePool(null);
    this.cardPanel.close();
    this.updateCards(null);
    this.updateDance(null);
    this.watchingSofa = null;
    this.sofaController = null;
    this.refreshWatchScreens();
    if (this.mini.isOpen) void this.mini.toggle();
    void this.voice.setMic(false);
    this.voice.dispose();
    if (this.game) this.game.inputEnabled = false;
    this.setCinema(false);
    if (this.screenTimer) clearTimeout(this.screenTimer);
    this.screenTimer = null;
    this.showStageItem(null);
    this.sync.apply({ item: null, startedAt: 0, pausedAt: null, duration: null });
    $('#hud').hidden = true;
  }

  // ---------- joining ----------

  private ensureClock(): Promise<void> {
    if (!this.clockReady) this.clockReady = this.clock.start();
    return this.clockReady;
  }

  private join(roomId: string, profile: Profile): void {
    // This runs inside the click handler: it is the user gesture that unlocks audio.
    this.sync.enable();
    unlockAudio();
    this.profile = profile;
    this.password = this.gate.password();
    this.gate.setBusy(true);
    if (this.socket.connected) this.sendJoin(roomId, profile);
    else this.socket.once('connect', () => this.sendJoin(roomId, profile));
  }

  private sendJoin(roomId: string, profile: Profile): void {
    const create = this.isCreating(roomId);
    const req = { roomId, name: profile.name, look: profile.look, password: this.password || undefined, create, watch: true };
    this.socket.emit('room:join', req, async (res) => {
      if (!res.ok || !res.data) {
        const code = res.ok ? undefined : res.code;
        const msg = res.ok ? 'Không vào được phòng' : res.error;
        if (code === 'closed') {
          this.gate.setBusy(false);
          this.showClosed(roomId);
          return;
        }
        if (code === 'pending') {
          // Knocking: wait for the host (access:result), keep the button busy.
          this.waiting = { roomId, profile };
          this.gate.setBusy(true, 'Đang chờ chủ phòng…');
          this.gate.setError('🚪 Phòng cần chủ phòng duyệt. Đã báo chủ phòng, chờ chút nhé…');
          return;
        }
        this.waiting = null;
        this.gate.setBusy(false);
        if (code === 'password') this.gate.needPassword(msg);
        else this.gate.setError(msg);
        return;
      }
      this.waiting = null;
      if (create) sessionStorage.removeItem(CREATED_KEY);
      await Promise.race([this.ensureClock(), new Promise((r) => setTimeout(r, 2500))]);
      this.gate.setBusy(false);
      this.gate.hide();
      this.enterRoom(res.data);
    });
  }

  private updatePool(state: PoolState | null): void {
    this.poolState = state;
    this.lounge?.pool.setState(state);
    this.lounge?.avatars.setPoolGroups(state?.players ?? []);
    this.poolPanel.sync(state, this.state?.selfId ?? null);
  }

  private danceAction(action: DanceAction) {
    if (!this.socket.connected) return;
    this.socket.timeout(4000).emit('dance:act', action, (err, res) => {
      if (err) toast('Mất kết nối với sàn nhảy', 'error');
      else if (!res.ok) toast(res.error, 'error');
    });
  }

  private updateDance(state: DanceState | null) {
    this.danceState = state;
    const selfId = this.state?.selfId ?? '';
    this.lounge?.setDance(state, selfId);
    this.dancePanel.sync(state, selfId);
  }

  private updateCards(view: CardTableView | null): void {
    this.cardState = view;
    this.cardPanel.sync(view);
    this.lounge?.setCardTable(view);
  }

  private enterRoom(snap: RoomSnapshot): void {
    this.poolPanel.close();
    this.watchingSofa = null;
    this.sofaController = null;
    this.mainItem = snap.playback.item;
    this.watchStatus = snap.watch ?? { viewers: 0, item: null };
    this.state = {
      roomId: snap.roomId,
      selfId: snap.selfId,
      hostId: snap.hostId,
      members: snap.members,
      queue: snap.queue,
      playback: snap.playback,
      votes: snap.votes,
      djId: snap.djId,
      kick: snap.kick,
      mixSec: snap.mixSec,
      access: snap.access,
      rejoinToken: snap.rejoinToken,
    };
    this.updatePool(snap.pool ?? null);
    $('#hud').hidden = false;
    $('#room-code').textContent = snap.roomId;
    this.refreshWatchScreens();
    if (this.game) this.game.inputEnabled = true;
    this.renderRoomDisplay();

    const self = snap.members.find((m) => m.id === snap.selfId);
    if (self) this.game?.setSelf(self);
    this.updateCards(snap.cards ?? null);
    this.updateDance(snap.dance ?? null);
    this.voice.setSelf(snap.selfId, snap.iceServers);
    this.onMembers(snap.members, snap.hostId);
    this.onDj(snap.djId);
    this.renderMix();
    this.renderKick();
    this.renderAccess();
    this.renderRequests(snap.requests);
    this.updateCheersButton();
    // After a reconnect the server has forgotten our mic: tell it again.
    if (this.voice.micOn) this.socket.emit('mic', true);
    this.chat.reset(snap.chat);
    this.queue.render(snap.queue);
    this.onPlayback(snap.playback, true);
    this.onVotes(snap.votes);
  }

  // ---------- socket events ----------

  private wireSocket(): void {
    const s = this.socket;
    s.on('connect', () => {
      void this.ensureClock();
      // The server forgets us on disconnect; rejoin transparently.
      if (this.state && this.profile && !this.kickedOut) {
        const { roomId, rejoinToken } = this.state;
        // Someone who was just inside may reopen the room (e.g. the server restarted under us),
        // but only within the time an empty room is kept anyway.
        const create = Date.now() - this.disconnectedAt < LIMITS.emptyRoomTtlMs;
        const req = { roomId, name: this.profile.name, look: this.profile.look, token: rejoinToken, password: this.password || undefined, create, watch: true };
        s.emit('room:join', req, (res) => {
          if (res.ok && res.data) {
            this.enterRoom(res.data);
            toast('Đã kết nối lại', 'ok', 2000);
          } else if (!res.ok && res.code === 'closed') this.showClosed(roomId);
          else if (!res.ok) toast(`Không vào lại được phòng: ${res.error}`, 'error', 6000);
        });
      } else if (this.waiting) {
        // Our knock was forgotten with the old connection: knock again.
        this.sendJoin(this.waiting.roomId, this.waiting.profile);
      }
    });
    s.on('disconnect', () => {
      this.updateCards(null);
      this.updateDance(null);
      this.disconnectedAt = Date.now();
      if (this.state && !this.kickedOut) toast('Mất kết nối, đang nối lại…', 'error');
    });
    s.on('dance:state', state => { if (this.state) this.updateDance(state); });
    s.on('cards:state', (view) => { if (this.state) this.updateCards(view); });
    s.on('pool:state', (state) => { if (this.state) this.updatePool(state); });
    s.on('mic', ({ memberId, on }) => {
      const m = this.state?.members.find((x) => x.id === memberId);
      if (m) m.mic = on;
      this.game?.avatars.setMic(memberId, on);
      this.voice.setRemoteMic(memberId, on);
      this.renderPeople();
    });
    s.on('rtc:signal', ({ from, data }) => void this.voice.onSignal(from, data as never));
    s.on('punch', ({ memberId }) => this.game?.avatars.punch(memberId));
    s.on('jump', ({ memberId }) => this.game?.avatars.jump(memberId));
    s.on('hit', (h) => {
      const member = this.state?.members.find((m) => m.id === h.victimId);
      if (member) member.hp = h.hp;
      this.game?.onHit(h);
    });
    s.on('hp', ({ memberId, hp }) => {
      const member = this.state?.members.find((m) => m.id === memberId);
      if (member) member.hp = hp;
      this.game?.avatars.setHp(memberId, hp);
    });
    s.on('dj:update', (djId) => this.onDj(djId));
    s.on('drink', ({ memberId, drink, spilled }) => {
      if (spilled) this.game?.spill(memberId, this.game?.avatars.byId(memberId)?.drink ?? null);
      this.game?.avatars.setDrink(memberId, drink);
      const m = this.state?.members.find((x) => x.id === memberId);
      if (m) m.drink = drink;
      if (memberId === this.state?.selfId) {
        this.updateCheersButton();
        if (spilled) toast('Bị đấm rớt ly rồi 😭', 'info', 2500);
        else if (drink) {
          this.game?.drinkServed();
          toast('Chọn Dô! để cụng ly cùng bạn bè hoặc với Linh khi ngồi một mình 🍻', 'ok', 3000);
        }
      }
    });
    s.on('cheers:update', (c) => this.game?.cheersCountdown(c, c.at - this.clock.now()));
    s.on('cheers:go', (c) => this.game?.cheersGo(c));
    s.on('react', ({ memberId, emoji }) => this.onReact(memberId, emoji));
    s.on('access:update', (mode) => {
      if (!this.state) return;
      this.state.access = mode;
      this.renderAccess();
    });
    s.on('access:requests', (list) => this.renderRequests(list));
    s.on('access:result', (res) => {
      const w = this.waiting;
      if (!w) return;
      if (res.ok) {
        this.gate.setError('✅ Chủ phòng cho vào rồi!');
        this.sendJoin(w.roomId, w.profile);
      } else {
        this.waiting = null;
        this.gate.setBusy(false);
        this.gate.setError(res.error ?? 'Chủ phòng chưa cho vào');
      }
    });
    s.on('mix:update', (sec) => {
      if (!this.state || this.watchingSofa) return;
      this.state.mixSec = sec;
      this.renderMix();
    });
    s.on('dj:fx', ({ fx }) => this.game?.playFx(fx));
    s.on('kick:update', (vote) => {
      if (!this.state) return;
      this.state.kick = vote;
      this.renderKick();
    });
    s.on('kicked', () => {
      // No auto-rejoin: the server hangs up right after this.
      this.exitRoom();
      $('#kicked').hidden = false;
    });
    s.on('members:update', (members, hostId) => this.onMembers(members, hostId));
    s.on('positions', (batch, at) => {
      const selfId = this.state?.selfId;
      for (const { id, x, z } of batch) {
        const member = this.state?.members.find((m) => m.id === id);
        if (member && id !== selfId) Object.assign(member, { x, z });
      }
      this.game?.avatars.applyPositions(
        batch.filter((p) => p.id !== selfId),
        at,
      );
    });
    s.on('emote', ({ memberId, emote }) => {
      const member = this.state?.members.find((m) => m.id === memberId);
      if (member) member.emote = emote;
      this.game?.avatars.setEmote(memberId, emote);
      // The server cancels our emote when we walk; keep the wheel highlight honest.
      if (memberId === this.state?.selfId && !emote) this.wheel.setActive(null);
    });
    s.on('chat:msg', (msg) => {
      this.chat.add(msg);
      const body = document.body.classList;
      if (body.contains('cinema') && !body.contains('cinema-ui')) $('#cinema-dot').hidden = false;
      if (this.isCollapsed('chat-panel')) {
        this.chatUnread++;
        const badge = $('#chat-unread');
        badge.hidden = false;
        badge.textContent = this.chatUnread > 99 ? '99+' : String(this.chatUnread);
      }
      if (msg.kind === 'user') this.game?.avatars.say(msg.memberId, msg.text);
    });
    s.on('queue:update', (queue) => {
      if (!this.state || this.watchingSofa) return;
      this.state.queue = queue;
      this.queue.render(queue);
      this.renderMix();
    });
    s.on('playback:update', (pb) => {
      this.mainItem = pb.item;
      if (this.watchingSofa) this.refreshWatchScreens();
      else this.onPlayback(pb);
    });
    s.on('votes:update', (v) => { if (!this.watchingSofa) this.onVotes(v); });
    s.on('watch:media', (media) => this.onWatchMedia(media));
    s.on('watch:status', (status) => {
      this.watchStatus = status;
      this.refreshWatchScreens();
    });
  }

  private onWatchMedia(media: WatchMedia): void {
    const state = this.state;
    if (!state) return;
    const side = media.sofa ? media.side ?? 'right' : null;
    const switched = this.watchingSofa !== side;
    this.watchingSofa = side;
    this.sofaController = media.controllerId;
    if (!media.sofa) this.mainItem = media.playback.item;
    this.refreshWatchScreens();
    state.queue = media.queue;
    state.mixSec = media.mixSec;
    this.applyControl();
    this.queue.render(media.queue);
    this.onPlayback(media.playback, switched, switched);
    this.onVotes(media.votes);
  }

  private refreshWatchScreens(): void {
    const side = this.watchingSofa;
    $('#watch-session').hidden = !side;
    if (side) $('#watch-session strong').textContent = WATCH_SOFAS[side].label;
    $('#dj-panel').hidden = !!this.watchingSofa || !this.state || this.state.djId !== this.state.selfId;
    this.video.setWatchScreen(this.watchingSofa);
    const stageViewers = Math.max(0, (this.state?.members.length ?? 0) - this.watchStatus.viewers);
    this.game?.setWatchScreens(this.watchingSofa, this.mainItem, this.watchStatus, stageViewers);
  }

  private onMembers(members: Member[], hostId: string | null): void {
    if (!this.state) return;
    this.state.members = members;
    this.state.hostId = hostId;
    if (this.watchingSofa) this.refreshWatchScreens();
    this.game?.avatars.sync(members, hostId);
    this.chat.setMembers(members);
    $('#people-count').textContent = String(members.length);
    this.voice.setMembers(members);
    this.updateCheersButton();
    this.applyControl();
    this.renderPeople();
  }

  /** Host and DJ share the music controls. */
  private applyControl(): void {
    if (!this.state) return;
    const { selfId } = this.state;
    const control = this.canControl();
    this.np.setHost(control);
    this.queue.setIdentity(selfId, control);
    this.renderMix();
    this.renderAccess();
  }

  // ---------- bar ----------

  private openDrinkMenu(): void {
    const local = this.game?.avatars.local;
    const menu = $('#drink-menu');
    menu.hidden = false;
    const cur = local?.drink ?? null;
    document.querySelectorAll<HTMLButtonElement>('#drink-menu [data-drink]').forEach((b) =>
      b.classList.toggle('on', b.dataset.drink === cur),
    );
    $('#drink-drop').hidden = !cur;
  }

  private orderDrink(drink: DrinkId | null): void {
    this.game?.flushPosition(); // the server only pours at the bar
    this.socket.emit('drink:set', drink);
    $('#drink-menu').hidden = true;
  }

  private updateCheersButton(): void {
    $('#cheers-btn').hidden = !this.game?.avatars.local?.drink;
  }

  // ---------- reactions ----------

  private onReact(memberId: string, emoji: string): void {
    if (this.minimal) return;
    this.game?.avatars.react(memberId, emoji);
    // A burst of reactions from the room turns into a storm across the screen.
    const now = performance.now();
    this.reactTimes.push(now);
    while (this.reactTimes.length && now - this.reactTimes[0] > 3000) this.reactTimes.shift();
    if (this.reactTimes.length >= 8 && now - this.lastStorm > 5000) {
      this.lastStorm = now;
      this.reactStorm(emoji);
    }
  }

  private reactStorm(main: string): void {
    const box = $('#react-storm');
    const pool = [main, main, main, ...REACTIONS];
    for (let i = 0; i < 34; i++) {
      const el = document.createElement('span');
      el.textContent = pool[Math.floor(Math.random() * pool.length)];
      el.style.left = `${Math.random() * 96}%`;
      el.style.setProperty('--size', `${28 + Math.random() * 40}px`);
      el.style.setProperty('--dur', `${2.4 + Math.random() * 1.8}s`);
      el.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 80)}deg`);
      el.style.animationDelay = `${Math.random() * 0.9}s`;
      el.addEventListener('animationend', () => el.remove(), { once: true });
      box.appendChild(el);
    }
  }

  // ---------- room access ----------

  private renderAccess(): void {
    const s = this.state;
    if (!s) return;
    const host = s.selfId === s.hostId;
    document.querySelectorAll<HTMLButtonElement>('#access-options [data-access]').forEach((b) => {
      b.classList.toggle('on', b.dataset.access === s.access);
      b.disabled = !host;
    });
    const lock = $('#room-lock');
    lock.hidden = s.access === 'open';
    lock.textContent = s.access === 'password' ? '🔒' : '🚪';
    lock.title = s.access === 'password' ? 'Phòng có mật khẩu' : 'Chủ phòng duyệt người vào';
    const form = $('#access-pass-form');
    if (!host) form.hidden = true;
    const note =
      s.access === 'open'
        ? 'Ai có link cũng vào được.'
        : s.access === 'password'
          ? 'Người mới phải nhập mật khẩu (người đang trong phòng rớt mạng thì vẫn vào lại được).'
          : 'Người mới phải chờ chủ phòng bấm "Cho vào".';
    $('#access-note').textContent = host ? note : `${note} Chỉ chủ phòng đổi được.`;
  }

  private setAccess(mode: AccessMode, password?: string): void {
    this.socket.timeout(5000).emit('access:set', { mode, password }, (err, res) => {
      if (err) toast('Máy chủ phản hồi chậm, thử lại nhé', 'error');
      else if (!res.ok) toast(res.error, 'error');
      else {
        $('#access-pass-form').hidden = true;
        if (mode === 'password') toast(`Đã khoá phòng. Mật khẩu: ${password}`, 'ok', 5000);
      }
    });
  }

  private renderRequests(list: AccessRequest[]): void {
    const box = $('#access-requests');
    box.replaceChildren(
      ...list.slice(0, 4).map((r) => {
        const card = document.createElement('div');
        card.className = 'access-req';
        const text = document.createElement('span');
        const name = document.createElement('strong');
        name.textContent = r.name;
        text.append('🚪 ', name, ' muốn vào phòng');
        const yes = document.createElement('button');
        yes.type = 'button';
        yes.className = 'btn btn-small btn-primary';
        yes.textContent = 'Cho vào';
        yes.addEventListener('click', () => this.socket.emit('access:decide', { id: r.id, allow: true }));
        const no = document.createElement('button');
        no.type = 'button';
        no.className = 'btn btn-small';
        no.textContent = 'Từ chối';
        no.addEventListener('click', () => this.socket.emit('access:decide', { id: r.id, allow: false }));
        card.append(text, yes, no);
        return card;
      }),
    );
  }

  // ---------- collapsible panels ----------

  private isCollapsed(id: string): boolean {
    return $(`#${id}`).classList.contains('collapsed') && matchMedia('(min-width: 761px)').matches;
  }

  private setCollapsed(id: string, collapsed: boolean): void {
    $(`#${id}`).classList.toggle('collapsed', collapsed);
    const saved = new Set<string>(JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '[]'));
    if (collapsed) saved.add(id);
    else saved.delete(id);
    localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...saved]));
    if (id === 'chat-panel' && !collapsed) {
      this.chatUnread = 0;
      $('#chat-unread').hidden = true;
    }
  }

  private canControl(): boolean {
    const s = this.state;
    if (this.watchingSofa) return !!s && s.selfId === this.sofaController;
    return !!s && (s.selfId === s.hostId || s.selfId === s.djId);
  }

  // ---------- AutoMix ----------

  private renderMix(): void {
    const s = this.state;
    if (!s) return;
    const control = this.canControl();
    document.querySelectorAll<HTMLButtonElement>('#mix-options [data-mix]').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.mix) === s.mixSec);
      b.disabled = !control;
      b.title = control ? '' : 'Chỉ chủ phòng hoặc DJ chỉnh được';
    });
    const pb = s.playback;
    const canMix =
      !!pb.item && !pb.item.live && !s.queue[0]?.live && pb.pausedAt === null && s.queue.length > 0 && !this.mixBusy();
    const btn = $<HTMLButtonElement>('#mix-btn');
    btn.disabled = !canMix;
    btn.classList.toggle('mixing', this.sync.mixing);
    btn.title = s.queue.length ? 'Mix sang bài tiếp theo ngay (AutoMix)' : 'Hàng đợi trống — chưa có bài để mix';
    const dj = document.querySelector<HTMLButtonElement>('#dj-panel [data-dj="mix"]');
    if (dj) dj.disabled = !canMix;
  }

  /** A crossfade is announced or running (the server forgets `mix` once the fade is over). */
  private mixBusy(): boolean {
    const pb = this.state?.playback;
    return this.sync.mixing || (!!pb?.mix && this.clock.now() < pb.startedAt + pb.mix.fadeMs);
  }

  private mixNow(): void {
    this.socket.emit('mix:now', this.watchTarget);
  }

  private onDj(djId: string | null): void {
    if (!this.state) return;
    this.state.djId = djId;
    this.game?.setDj(djId);
    const me = djId === this.state.selfId;
    $('#dj-panel').hidden = !!this.watchingSofa || !me;
    this.applyControl();
    this.renderPeople();
  }

  // ---------- voice ----------

  private async toggleMic(): Promise<void> {
    if (!this.state) return;
    const on = !this.voice.micOn;
    const btn = $<HTMLButtonElement>('#mic-btn');
    btn.disabled = true;
    const ok = await this.voice.setMic(on);
    btn.disabled = false;
    if (!ok) {
      toast(
        window.isSecureContext
          ? 'Không mở được mic — hãy cho phép trình duyệt dùng micro'
          : 'Mic chỉ chạy trên HTTPS hoặc localhost (dùng link tunnel https)',
        'error',
        6000,
      );
      return;
    }
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', String(on));
    $('#mic-label').textContent = on ? 'Mic bật' : 'Mic';
    this.socket.emit('mic', on);
    this.game?.avatars.setMic(this.state.selfId, on);
    const local = this.game?.avatars.local;
    const onStageNow = !!local && onStage(local.position.x, local.position.z);
    // On stage the karaoke tip (updateVoice) says it better; one toast at a time.
    if (this.game && on && !onStageNow) toast('🎤 Mic bật — gần nghe rõ, xa nghe nhỏ. Lên sân khấu để hát cho cả phòng', 'ok', 4000);
  }

  private updateVoice(): void {
    const state = this.state;
    if (!state) return;
    const self = state.members.find((m) => m.id === state.selfId);
    const listener = this.game?.listenerPose() ??
      (self ? { x: self.x, y: 1.6, z: self.z, fx: 0, fz: -1 } : null);
    this.voice.update(listener, (id) => {
      const a = this.game?.avatars.byId(id);
      if (a) {
        const p = a.position;
        return { x: p.x, y: p.y + 1.6, z: p.z, singer: onStage(p.x, p.z) };
      }
      const member = state.members.find((m) => m.id === id);
      if (!member) return null;
      const singer = onStage(member.x, member.z);
      return { x: member.x, y: singer ? 2.6 : 1.6, z: member.z, singer };
    });
    // One-time karaoke tip when we take the stage with the mic on.
    const local = this.game?.avatars.local;
    if (!this.karaokeHinted && this.voice.micOn && local && onStage(local.position.x, local.position.z)) {
      this.karaokeHinted = true;
      toast('🎤 Đang hát trên sân khấu — cả phòng nghe rõ. Nên đeo tai nghe', 'info', 5000);
    }
  }

  // ---------- people / vote kick ----------

  private renderPeople(): void {
    const panel = $('#people-panel');
    if (!this.state || panel.hidden) return;
    const { members, selfId, hostId, djId, kick } = this.state;
    const list = $('#people-list');
    list.replaceChildren(
      ...members.map((m) => {
        const li = document.createElement('li');
        const dot = document.createElement('span');
        dot.className = 'pl-dot';
        dot.style.background = AVATAR_COLORS[m.look.color] ?? '#999';
        const name = document.createElement('span');
        name.className = 'pl-name';
        name.textContent = m.id === selfId ? `${m.name} (bạn)` : m.name;
        const tags = document.createElement('span');
        tags.className = 'pl-tags';
        tags.textContent = `${m.id === hostId ? '♛' : ''}${m.id === djId ? '🎧' : ''}${m.mic ? '🎤' : ''}`;
        li.append(dot, name, tags);
        if (m.id !== selfId) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn-kick';
          b.textContent = 'Vote kick';
          b.disabled = !!kick;
          b.addEventListener('click', () => this.startKick(m.id));
          li.appendChild(b);
        }
        return li;
      }),
    );
  }

  private startKick(targetId: string): void {
    this.socket.timeout(5000).emit('kick:start', { targetId }, (err, res) => {
      if (err) toast('Máy chủ phản hồi chậm, thử lại nhé', 'error');
      else if (!res.ok) toast(res.error, 'error');
      else $('#people-panel').hidden = true;
    });
  }

  private renderKick(): void {
    const v = this.state?.kick ?? null;
    const banner = $('#kick-banner');
    banner.hidden = !v;
    this.renderPeople();
    if (!v || !this.state) return;
    const me = this.state.selfId;
    const target = v.targetId === me;
    $('#kick-text').textContent = target
      ? `Mọi người đang vote kick bạn…`
      : `🗳️ ${v.byName} muốn kick ${v.targetName}`;
    $('#kick-count').textContent = `${v.yes.length}/${v.needed}`;
    $('#kick-actions').hidden = target;
    const voted = v.yes.includes(me);
    $('#kick-yes').classList.toggle('voted', voted);
    this.tickKick();
  }

  private tickKick(): void {
    const v = this.state?.kick;
    if (!v) return;
    const left = Math.max(0, Math.ceil((v.endsAt - this.clock.now()) / 1000));
    $('#kick-time').textContent = `${left}s`;
  }

  private onPlayback(pb: Playback, force = false, switched = false): void {
    if (!this.state) return;
    const prevId = this.state.playback.item?.id ?? null;
    this.state.playback = pb;
    if (force || prevId !== (pb.item?.id ?? null) || this.screenTimer !== null) {
      if (this.screenTimer) clearTimeout(this.screenTimer);
      this.screenTimer = null;
      const wait = pb.mix && pb.pausedAt === null ? pb.startedAt - this.clock.now() : 0;
      // AutoMix: the old video stays on the big screen (and dissolves) until the new track starts.
      if (wait > 0 && !force) {
        this.screenTimer = setTimeout(() => {
          this.screenTimer = null;
          this.showStageItem(pb.item);
        }, wait);
      } else this.showStageItem(pb.item);
    }
    this.renderMix();
    this.np.setPlayback(pb, this.state.selfId);
    if (switched) this.sync.switchSession(pb);
    else this.sync.apply(pb);
    this.renderRoomDisplay();
  }

  private showStageItem(item: QueueItem | null): void {
    this.stageItem = item;
    this.game?.setItem(item);
    const label = $('#record-label');
    label.replaceChildren();
    if (item?.thumbnail) {
      const art = new Image();
      art.id = 'record-art';
      art.alt = '';
      art.addEventListener('error', () => art.remove(), { once: true });
      art.src = `/api/img?u=${encodeURIComponent(item.thumbnail)}`;
      label.append(art);
    }
    this.renderRoomDisplay();
  }

  private renderRoomDisplay(): void {
    const display = $('#room-display');
    const controls = $('#now-playing');
    const turntable = $('#turntable');
    const compactRoom = this.minimal && this.state !== null;
    const youtube = this.stageItem?.source === 'youtube';
    turntable.hidden = !compactRoom;
    this.video.show(youtube);
    if (compactRoom && controls.parentElement !== display) display.append(controls);
    else if (!compactRoom && controls.parentElement === display) $('#dj-panel').before(controls);
    if (compactRoom && youtube) {
      if (turntable.parentElement !== controls) controls.prepend(turntable);
    } else if (turntable.parentElement !== display) display.prepend(turntable);
    const playing = String(
      !!this.stageItem && this.state?.playback.pausedAt === null && this.sync.status.state === 'playing',
    );
    if (display.dataset.playing !== playing) display.dataset.playing = playing;
  }

  private onVotes(v: Votes): void {
    if (!this.state) return;
    this.state.votes = v;
    this.np.setVotes(v, this.state.selfId);
  }

  // ---------- actions ----------

  private sendChat(text: string): Promise<boolean> {
    return new Promise((resolve) => {
      this.socket.timeout(5000).emit('chat:send', { text }, (err, res) => {
        if (err) {
          toast('Không gửi được tin nhắn', 'error');
          return resolve(false);
        }
        if (!res.ok) toast(res.error, 'error');
        resolve(res.ok);
      });
    });
  }

  private searchTracks(q: string): Promise<SearchHit[] | null> {
    return new Promise((resolve) => {
      this.socket.timeout(12000).emit('search', { q }, (err, res) => {
        if (err) {
          toast('Máy chủ phản hồi chậm, thử lại nhé', 'error');
          return resolve(null);
        }
        if (!res.ok) {
          toast(res.error, 'error', 5000);
          return resolve(null);
        }
        resolve(res.data ?? []);
      });
    });
  }

  // ---------- cinema mode ----------

  /** Fold the HUD into the floating button while the active screen is framed. */
  private setCinema(on: boolean): void {
    const body = document.body.classList;
    body.toggle('cinema', on);
    if (!on) {
      this.setCinemaUi(false);
      body.remove('cinema-idle');
      $('#cinema-dot').hidden = true;
      clearTimeout(this.cinemaIdleTimer);
      return;
    }
    this.pokeCinema();
    toast('🎬 Chế độ rạp phim · nút ☰ để mở hàng đợi, chat · E/Esc để đứng dậy', 'ok', 4000);
  }

  private setCinemaUi(open: boolean): void {
    document.body.classList.toggle('cinema-ui', open);
    $('#cinema-fab').setAttribute('aria-expanded', String(open));
    if (open) $('#cinema-dot').hidden = true;
  }

  private cinemaIdleTimer: ReturnType<typeof setTimeout> | undefined;

  /** Mouse moved: show the floating button again, and fade it after a quiet moment. */
  private pokeCinema(): void {
    if (!document.body.classList.contains('cinema')) return;
    document.body.classList.remove('cinema-idle');
    clearTimeout(this.cinemaIdleTimer);
    this.cinemaIdleTimer = setTimeout(() => document.body.classList.add('cinema-idle'), 2500);
  }

  private wireCinema(): void {
    const body = document.body.classList;
    $('#cinema-fab').addEventListener('click', () => this.setCinemaUi(!body.contains('cinema-ui')));
    // Clicking the picture hides the panels again.
    $('#stage-host').addEventListener('pointerdown', () => {
      if (body.contains('cinema-ui')) this.setCinemaUi(false);
    });
    // Typing (Enter to chat) or tabbing into the HUD brings the panels up.
    $('#hud').addEventListener('focusin', (e) => {
      if (body.contains('cinema') && (e.target as HTMLElement).id !== 'cinema-fab') this.setCinemaUi(true);
    });
    // Esc hides the panels first; only with them hidden does it stand up (LoungeGame).
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape' || !body.contains('cinema-ui') || $<HTMLDialogElement>('#graphics-settings').open) return;
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return; // the input's own Esc
        e.stopPropagation();
        this.setCinemaUi(false);
      },
      true,
    );
    window.addEventListener('pointermove', () => this.pokeCinema(), { passive: true });
  }

  private addTrack(url: string): Promise<boolean> {
    return new Promise((resolve) => {
      this.socket.timeout(15000).emit('queue:add', { url, sofa: this.watchTarget }, (err, res) => {
        if (err) {
          toast('Máy chủ phản hồi chậm, thử lại nhé', 'error');
          return resolve(false);
        }
        if (!res.ok) toast(res.error, 'error', 5000);
        else if (res.data) toast(playlistToast(res.data), 'ok', res.data.cut ? 5000 : 2500);
        else toast('Đã thêm vào hàng đợi', 'ok', 1800);
        resolve(res.ok);
      });
    });
  }

  private wireAudioUpload(): void {
    const row = $('#audio-upload');
    const button = $<HTMLButtonElement>('#audio-upload-btn');
    const input = $<HTMLInputElement>('#audio-upload-file');
    this.socket.on('connect', () => {
      this.socket.timeout(5000).emit('upload:available', (error, enabled) => {
        row.hidden = !!error || !enabled;
      });
    });
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      if (file.size > MAX_AUDIO_UPLOAD_BYTES) {
        toast('Tệp nhạc vượt quá 20 MB', 'error');
        return;
      }
      button.disabled = true;
      button.textContent = 'Đang xử lý nhạc…';
      try {
        const ticket = await this.socket.timeout(5000).emitWithAck('upload:prepare', { name: file.name, sofa: this.watchTarget });
        if (!ticket.ok || !ticket.data) {
          toast(ticket.ok ? 'Không mở được phiên tải nhạc' : ticket.error, 'error');
          return;
        }
        const response = await fetch(`/api/audio/upload/${ticket.data}`, {
          method: 'POST',
          body: file,
          headers: { 'Content-Type': 'application/octet-stream' },
          signal: AbortSignal.timeout(150_000),
        });
        const result = await response.json() as Ack;
        if (result.ok) toast('Đã thêm vào hàng đợi', 'ok');
        else toast(result.error, 'error');
      } catch {
        toast('Không tải được nhạc, thử lại nhé', 'error');
      } finally {
        button.disabled = false;
        button.textContent = 'Tải tệp âm thanh';
      }
    });
  }

  // ---------- sync / HUD ----------

  private wireSync(): void {
    const session = crypto.getRandomValues(new Uint32Array(1))[0];
    const started = performance.now();
    let reconnects = 0;
    this.socket.on('connect', () => {
      if (this.state) reconnects++;
    });
    this.sync.onMetrics = (counters, windowMs) => {
      if (!this.state || !this.socket.connected) return;
      this.socket.volatile.emit('player:metrics', {
        ...counters, windowMs, session, reconnects,
        ageSec: Math.round((performance.now() - started) / 1000),
        rttMs: Math.max(0, Math.round(this.clock.latestRtt)),
      });
    };
    this.sync.onReportDuration = (itemId, duration) => this.socket.emit('player:report', { itemId, duration, sofa: this.watchTarget });
    this.sync.onReportError = (itemId, error) => {
      this.socket.emit('player:report', { itemId, error, sofa: this.watchTarget });
      toast(`Bài này không phát được trên trình duyệt của bạn (${error}). Nếu đa số cũng lỗi, phòng sẽ tự bỏ qua.`, 'error', 6000);
    };
    this.sync.onStatus = (s) => {
      $('#unblock').hidden = !s.blocked;
      this.renderRoomDisplay();
    };
  }

  private wireHud(): void {
    const settings = $<HTMLDialogElement>('#graphics-settings');
    const openSettings = () => {
      this.game?.clearKeys();
      settings.showModal();
    };
    document.querySelectorAll('[data-graphics-open]').forEach((button) =>
      button.addEventListener('click', openSettings),
    );
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (event.repeat) {
        if (settings.open) event.preventDefault();
        return;
      }
      if (event.defaultPrevented || event.isComposing || settings.open || this.game?.cinema ||
          (this.watchingSofa && this.game)) return;
      const target = event.target;
      if (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest('input, textarea, select, dialog'))) return;
      event.preventDefault();
      openSettings();
    });
    $<HTMLInputElement>('#graphics-fps').addEventListener('input', (event) => {
      const rate = FRAME_RATES[(event.currentTarget as HTMLInputElement).valueAsNumber];
      if (rate === undefined) return;
      this.frameRate = rate;
      localStorage.setItem(FPS_KEY, String(rate));
      this.lounge?.setFrameRate(rate);
      this.syncFrameRateControl();
    });
    $<HTMLInputElement>('#minimal-toggle').addEventListener('change', (event) => {
      void this.setMinimal((event.currentTarget as HTMLInputElement).checked);
    });
    $('#graphics-quality').addEventListener('change', (event) => {
      this.graphics = savedGraphics((event.target as HTMLInputElement).value);
      localStorage.setItem(GRAPHICS_KEY, this.graphics);
      localStorage.removeItem(AUTO_GRAPHICS_KEY);
      this.lounge?.setQuality(this.graphics);
      this.syncGraphicsSettings();
    });
    // collapsible panels, remembered across visits
    try {
      for (const id of JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '[]') as string[]) {
        if (id === 'chat-panel' || id === 'queue-panel') $(`#${id}`).classList.add('collapsed');
      }
    } catch {
      /* ignore a bad value */
    }
    document.querySelectorAll<HTMLButtonElement>('[data-collapse]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.collapse!;
        this.setCollapsed(id, !$(`#${id}`).classList.contains('collapsed'));
      }),
    );
    // clicking a collapsed header opens it again
    document.querySelectorAll<HTMLElement>('.panel .panel-head h3').forEach((h) =>
      h.addEventListener('click', () => {
        const panel = h.closest('.panel')!;
        if (panel.classList.contains('collapsed')) this.setCollapsed(panel.id, false);
      }),
    );

    // bar
    document.querySelectorAll<HTMLButtonElement>('#drink-menu [data-drink]').forEach((b) =>
      b.addEventListener('click', () => this.orderDrink(b.dataset.drink as DrinkId)),
    );
    $('#drink-drop').addEventListener('click', () => this.orderDrink(null));
    $('#drink-close').addEventListener('click', () => ($('#drink-menu').hidden = true));
    $('#cheers-btn').addEventListener('click', () => this.game?.cheers());
    this.wireCinema();
    window.addEventListener('keydown', (e) => {
      const menu = $('#drink-menu');
      if (menu.hidden || settings.open) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        menu.hidden = true;
      }
      const n = /^Digit([1-4])$/.exec(e.code)?.[1];
      if (n) {
        e.preventDefault();
        e.stopPropagation();
        this.orderDrink(DRINKS[Number(n) - 1]);
      }
    }, true);

    // reactions
    document.querySelectorAll<HTMLButtonElement>('#react-bar [data-react]').forEach((b) =>
      b.addEventListener('click', () => this.socket.emit('react', b.dataset.react as (typeof REACTIONS)[number])),
    );

    // room access (host)
    document.querySelectorAll<HTMLButtonElement>('#access-options [data-access]').forEach((b) =>
      b.addEventListener('click', () => {
        const mode = b.dataset.access as AccessMode;
        if (!(ACCESS_MODES as readonly string[]).includes(mode)) return;
        if (mode === 'password') {
          $('#access-pass-form').hidden = false;
          $<HTMLInputElement>('#access-pass').focus();
        } else this.setAccess(mode);
      }),
    );
    $<HTMLFormElement>('#access-pass-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const pw = $<HTMLInputElement>('#access-pass').value.trim();
      if (!pw) return;
      this.setAccess('password', pw);
    });
    const pip = $<HTMLButtonElement>('#pip-btn');
    pip.hidden = !this.mini.supported;
    pip.addEventListener('click', () => {
      this.mini.toggle().catch((err) => {
        console.warn('[lounge] picture-in-picture', err);
        toast('Không mở được cửa sổ nổi', 'error');
      });
    });
    this.mini.onChange = (open) => {
      pip.classList.toggle('on', open);
      pip.setAttribute('aria-label', open ? 'Đóng cửa sổ nổi' : 'Mở cửa sổ nổi');
      if (open) this.updateMini();
    };
    $('#mix-btn').addEventListener('click', () => this.mixNow());
    document.querySelectorAll<HTMLButtonElement>('#mix-options [data-mix]').forEach((b) =>
      b.addEventListener('click', () => this.socket.emit('mix:set', Number(b.dataset.mix), this.watchTarget)),
    );
    $('#mic-btn').addEventListener('click', () => void this.toggleMic());
    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.code === 'KeyM' && !e.repeat && this.state) void this.toggleMic();
    });
    const people = $('#people-panel');
    const togglePeople = () => {
      people.hidden = !people.hidden;
      this.renderPeople();
    };
    $('#people-btn').addEventListener('click', togglePeople);
    $('#people-btn').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') togglePeople();
    });
    $('#people-close').addEventListener('click', () => (people.hidden = true));
    $('#kick-yes').addEventListener('click', () => this.socket.emit('kick:vote', true));
    $('#kick-no').addEventListener('click', () => this.socket.emit('kick:vote', false));
    $('#kicked-rejoin').addEventListener('click', () => location.reload());
    document.querySelectorAll<HTMLButtonElement>('#dj-panel [data-fx]').forEach((b) =>
      b.addEventListener('click', () => {
        const fx = b.dataset.fx as (typeof DJ_FX)[number];
        if ((DJ_FX as readonly string[]).includes(fx)) this.socket.emit('dj:fx', fx);
      }),
    );
    document.querySelectorAll<HTMLButtonElement>('#dj-panel [data-dj]').forEach((b) =>
      b.addEventListener('click', () => {
        const action = b.dataset.dj;
        if (action === 'skip') this.socket.emit('host:skip', this.watchTarget);
        else if (action === 'pause') this.socket.emit(this.state?.playback.pausedAt !== null ? 'host:resume' : 'host:pause', this.watchTarget);
        else if (action === 'mix') this.mixNow();
      }),
    );
    $('#unblock').addEventListener('click', () => {
      this.sync.unblock();
      $('#unblock').hidden = true;
    });
    $('#copy-link').addEventListener('click', async () => {
      if (!this.state) return;
      const link = `${location.origin}/r/${this.state.roomId}`;
      try {
        await navigator.clipboard.writeText(link);
        toast('Đã copy link mời — gửi cho anh em nhé!', 'ok');
      } catch {
        toast(link, 'info', 8000);
      }
    });
    document.querySelectorAll<HTMLElement>('[data-open]').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.open!;
        document.querySelectorAll('.panel.open').forEach((p) => p.id !== id && p.classList.remove('open'));
        $(`#${id}`).classList.toggle('open');
      }),
    );
    document.querySelectorAll<HTMLElement>('[data-close]').forEach((b) =>
      b.addEventListener('click', () => $(`#${b.dataset.close}`).classList.remove('open')),
    );
    // Swipe only from the header so scrolling the list never dismisses it.
    for (const head of document.querySelectorAll<HTMLElement>('.panel-head')) {
      const panel = head.closest<HTMLElement>('.panel')!;
      let startY: number | null = null;
      head.addEventListener('pointerdown', (event) => {
        if (!event.isPrimary || event.pointerType !== 'touch' || !panel.classList.contains('open') ||
            (event.target as Element).closest('button') || !matchMedia('(max-width: 760px)').matches) return;
        head.setPointerCapture(event.pointerId);
        startY = event.clientY;
      });
      head.addEventListener('pointerup', (event) => {
        if (startY === null || !head.hasPointerCapture(event.pointerId)) return;
        if (event.clientY - startY > 48) panel.classList.remove('open');
        startY = null;
      });
      head.addEventListener('lostpointercapture', () => { startY = null; });
    }
    // Keep keyboard focus from leaking movement keys into the world while typing.
    document.addEventListener('focusin', (e) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT') this.game?.clearKeys();
    });
    $('#debug').hidden = !this.debug;
  }

  private updateMini(): void {
    const s = this.state;
    if (!s || !this.mini.isOpen) return;
    this.mini.update({
      playback: s.playback,
      votes: s.votes,
      selfId: s.selfId,
      canControl: this.canControl(),
      queueLength: s.queue.length,
      mixing: this.mixBusy(),
      volume: this.np.currentVolume(),
    });
  }

  private tickUi(): void {
    if (this.minimal) this.updateVoice();
    this.tickKick();
    // walked away from the bar: put the menu away
    const local = this.game?.avatars.local;
    if (!$('#drink-menu').hidden && local && !atBar(local.position.x, local.position.z)) $('#drink-menu').hidden = true;
    if (this.mini.isOpen) {
      this.updateMini();
      this.mini.tick();
    }
    // the mixing state flips on the client clock: keep the Mix buttons honest
    if (this.state) {
      const busy = this.mixBusy();
      if (busy !== $<HTMLButtonElement>('#mix-btn').disabled || this.sync.mixing !== $('#mix-btn').classList.contains('mixing'))
        this.renderMix();
    }
    const pb = this.state?.playback;
    if (!pb) return;
    const pos = this.sync.expectedPosition(pb);
    const dur = pb.duration ?? 0;
    this.np.tick(pos, dur);
    this.game?.screen.setProgress(Math.max(0, pos), dur);
    if (this.debug) {
      const s = this.sync.status;
      $('#debug').textContent = [
        `clock offset ${this.clock.offset.toFixed(0)}ms rtt ${this.clock.rtt.toFixed(0)}ms`,
        `player ${s.state} drift ${(s.drift * 1000).toFixed(0)}ms`,
        `expected ${s.expected.toFixed(2)}s`,
        JSON.stringify(this.game?.diagnostics()),
      ].join('\n');
    }
  }

  /** Test/debug hook (only exposed with ?debug). */
  snapshot() {
    return { state: this.state, sync: this.sync.status, render: this.game?.diagnostics() };
  }
}

function playlistToast(r: PlaylistAdded): string {
  const head = `Đã thêm ${r.added} bài từ playlist “${r.title}”`;
  if (r.cut === 'playlist') return `${head} (tối đa ${LIMITS.playlistMax} bài mỗi playlist)`;
  if (r.cut === 'yours') return `${head} (mỗi người tối đa ${LIMITS.queuePerUser} bài trong hàng đợi)`;
  if (r.cut === 'full') return `${head} (hàng đợi đã đầy)`;
  return head;
}

/** The old top setting was 120 FPS; anyone who picked it gets the new top, 90. */
function savedFrameRate(value: string | null): FrameRate | undefined {
  const fps = Number(value);
  return fps > 90 ? 90 : FRAME_RATES.find((rate) => rate === fps);
}

/** Medium unless the user picked another preset: high keeps laptop GPUs near full load. */
function savedGraphics(value: string | null): GraphicsQuality {
  return value === 'low' || value === 'high' ? value : 'medium';
}

