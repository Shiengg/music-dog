import { ARROWS, danceBeat, FALLBACK_TEMPOS, judge, type DanceAction, type DanceRound, type DanceState, type Grade } from '../../shared/dance';
import { el } from './dom';
import './dance.css';

const codes = ['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight'];
const lagKey = 'lounge.danceOffset';
const points = new Intl.NumberFormat('vi-VN');
function setText(node: HTMLElement, text: string) {
  if (node.textContent !== text) node.textContent = text;
}

export class DancePanel {
  private readonly root = el('section', 'dance-game');
  private readonly title = el('strong');
  private readonly picker = el('details', 'dance-tempo');
  private readonly tempo = el('summary');
  private readonly options = FALLBACK_TEMPOS.map(({ bpm, label }) => {
    const button = el('button');
    button.type = 'button';
    button.append(label, el('strong', '', bpm + ' BPM'));
    button.onclick = () => {
      this.picker.open = false;
      this.root.focus({ preventScroll: true });
      this.send({ type: 'tempo', bpm });
    };
    return button;
  });
  private readonly ranks = el('ol', 'dance-ranks');
  private readonly score = el('strong');
  private readonly combo = el('span');
  private readonly result = el('div', 'dance-grade');
  private readonly sequence = el('div', 'dance-sequence');
  private readonly cursor = el('i', 'dance-cursor');
  private readonly level = el('b', 'dance-level');
  private confirmed = -1;
  private readonly track = el('div', 'dance-meter');
  private readonly hint = el('div', 'dance-hint');
  private readonly winner = el('div', 'dance-winner');
  private round: DanceRound | null = null;
  private entered: number[] = [];
  private submitted = false;
  private frame = 0;
  private offset = 0;
  private feedback?: number;

  constructor(private readonly now: () => number, private readonly send: (action: DanceAction) => void) {
    this.root.hidden = true;
    this.root.tabIndex = -1;
    this.root.setAttribute('aria-label', 'Dance Battle');
    const music = el('div', 'dance-music');
    const menu = el('div', 'dance-tempo-menu');
    menu.append(el('b', '', 'Nhịp dự phòng'), ...this.options,
      el('small', '', 'Áp dụng cho cả sàn từ lượt sau khi thiếu dữ liệu nhịp.'));
    this.tempo.title = 'Chọn nhịp dự phòng cho cả sàn';
    this.picker.append(this.tempo, menu);
    music.append(el('b', '', '♫  DANCE BATTLE'), this.title, this.picker);
    this.root.addEventListener('pointerdown', event => {
      if (!this.picker.contains(event.target as Node)) this.picker.open = false;
    });
    const stats = el('div', 'dance-stats');
    stats.append(this.score, this.combo);
    const exit = el('button', 'dance-exit', 'Rời sàn  ×');
    exit.type = 'button';
    exit.onclick = () => this.send({ type: 'leave' });
    const deck = el('div', 'dance-deck');
    this.track.append(el('div', 'dance-zone'), this.cursor);
    this.result.setAttribute('role', 'status');
    const keys = el('div', 'dance-keys');
    [...ARROWS, 'SPACE'].forEach((text, i) => {
      const key = el('button', '', text);
      key.type = 'button';
      key.dataset.key = String(i);
      key.onpointerdown = event => {
        if (event.button !== 0) return;
        event.preventDefault();
        this.press(i);
      };
      key.onclick = event => { if (event.detail === 0) this.press(i); };
      keys.append(key);
    });
    const settings = el('details', 'dance-settings');
    const summary = el('summary', '', 'Độ trễ');
    const slider = el('input');
    slider.type = 'range';
    slider.min = '-120';
    slider.max = '220';
    slider.step = '10';
    slider.setAttribute('aria-label', 'Bù trễ âm thanh (ms)');
    slider.value = localStorage.getItem(lagKey) ?? '0';
    const adjust = () => {
      this.offset = slider.valueAsNumber;
      summary.textContent = 'Bù trễ ' + this.offset + ' ms';
    };
    adjust();
    slider.oninput = adjust;
    slider.onchange = () => localStorage.setItem(lagKey, slider.value);
    settings.append(summary, slider, el('small', '', 'Tăng nếu nghe nhịp muộn qua tai nghe.'));
    deck.append(this.level, this.hint, this.sequence, this.track, keys);
    this.root.append(music, stats, exit, settings, this.ranks, this.winner, this.result, deck);
    document.body.append(this.root);
    window.addEventListener('keydown', e => {
      if (this.root.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (this.picker.open) this.picker.open = false;
        else if (settings.open) settings.open = false;
        else if (!e.repeat) this.send({ type: 'leave' });
        return;
      }
      if (e.code === 'F7' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.stopImmediatePropagation();
        if (e.code === 'F7') e.preventDefault();
        return;
      }
      const key = e.code === 'Space' ? 4 : codes.indexOf(e.code);
      if (key < 0 || (settings.open && e.target === slider && key < 4)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) this.press(key);
    }, true);
  }

  sync(state: DanceState | null, selfId: string) {
    const me = state?.players.find(p => p.id === selfId);
    if (!state || !me) {
      if (!this.root.hidden) {
        this.root.hidden = true;
        this.picker.open = false;
        document.body.classList.remove('dance-active');
        cancelAnimationFrame(this.frame);
        clearTimeout(this.feedback);
        this.result.textContent = '';
        this.round = null;
        this.confirmed = -1;
        this.winner.textContent = '';
      }
      return;
    }
    const opened = this.root.hidden;
    if (opened) {
      this.root.hidden = false;
      document.body.classList.add('dance-active');
      this.root.focus({ preventScroll: true });
    }
    const r = state.round;
    setText(this.title, state.title || 'Chưa có bài hát');
    const bpm = state.fallbackBpm;
    const label = FALLBACK_TEMPOS.find(t => t.bpm === bpm)?.label;
    setText(this.tempo, !r ? 'Dự phòng · ' + bpm + ' BPM'
      : !r.fallback ? r.bpm + ' BPM · Theo nhạc'
      : r.bpm !== bpm ? r.bpm + ' → ' + bpm + ' BPM'
      : label + ' · ' + bpm + ' BPM');
    this.options.forEach((button, i) => {
      const selected = String(FALLBACK_TEMPOS[i].bpm === bpm);
      if (button.getAttribute('aria-pressed') !== selected) button.setAttribute('aria-pressed', selected);
    });
    setText(this.score, points.format(me.score));
    setText(this.combo, 'COMBO ×' + me.combo);
    const ranked = [...state.players].sort((a, b) => b.score - a.score);
    while (this.ranks.childElementCount > ranked.length) this.ranks.lastElementChild!.remove();
    ranked.forEach((p, i) => {
      let li = this.ranks.children.item(i);
      if (!li) {
        li = el('li');
        li.append(el('b', '', String(i + 1)), el('span'), el('strong'));
        this.ranks.append(li);
      }
      li.classList.toggle('mine', p.id === selfId);
      setText(li.children[1] as HTMLElement, p.name);
      setText(li.children[2] as HTMLElement, points.format(p.score));
    });
    setText(this.winner, state.winner ? '★  Bài trước · ' + state.winner : '');
    if (!r || this.round?.id !== r.id) {
      this.entered = [];
      this.submitted = false;
      this.level.textContent = r ? 'LV. ' + r.keys.length : '';
      if (r) this.track.style.setProperty('--window', (3600 / (r.beats[8] - r.beats[7])) + '%');
      this.sequence.replaceChildren(...(r?.keys ?? []).map(key => el('span', '', ARROWS[key])));
      this.hint.textContent = r ? 'Nhập chuỗi mũi tên rồi nhấn SPACE khi vạch chạm vùng vàng' : state.status;
    }
    this.round = r;
    this.root.classList.toggle('waiting', !r);
    if (r && me.judged === r.id && this.confirmed !== r.id) {
      this.confirmed = r.id;
      this.submitted = true;
      if (!me.grade) this.hint.textContent = 'Sẵn sàng cho lượt kế tiếp…';
      else if (this.result.textContent !== me.grade) this.show(me.grade);
    }
    if (!r) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.result.textContent = '';
    } else if (opened || !this.frame) this.tick();
  }

  private show(grade: Grade) {
    this.result.textContent = grade;
    this.result.dataset.grade = grade;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.result.animate([{ scale: '.75', opacity: .3 }, { scale: '1.12', opacity: 1 }, { scale: '1' }], { duration: 220 });
    }
    this.hint.textContent = grade === 'MISS' ? 'Thử lại ở lượt sau nhé!' : 'Đã chốt nhịp';
    clearTimeout(this.feedback);
    this.feedback = window.setTimeout(() => { this.result.textContent = ''; }, 1050);
  }

  private press(key: number) {
    const round = this.round;
    if (!round || this.submitted) return;
    const at = this.now() - this.offset;
    if (key === 4) {
      this.submitted = true;
      this.show(judge(round, this.entered, at));
      this.send({ type: 'hit', keys: this.entered, round: round.id, at });
    } else if (this.entered.length < round.keys.length) {
      if (round.keys[this.entered.length] !== key) {
        this.entered = [];
        for (const node of this.sequence.children) node.classList.remove('done');
        this.hint.textContent = 'Sai hướng · Nhập lại từ đầu';
        return;
      }
      this.sequence.children[this.entered.length].classList.add('done');
      this.entered.push(key);
      this.hint.textContent = this.entered.length === round.keys.length ? 'Canh vùng vàng · SPACE' : 'Đúng rồi, tiếp tục!';
    }
  }

  private tick = () => {
    if (this.round) {
      const now = this.now() - this.offset;
      const beat = danceBeat(this.round, now);
      this.cursor.style.transform = `translateX(${Math.max(0, Math.min(100, beat * 10))}%)`;
      if (!this.submitted && now > this.round.beats[8] + 180) {
        this.submitted = true;
        this.show('MISS');
      }
    }
    this.frame = requestAnimationFrame(this.tick);
  };
}
