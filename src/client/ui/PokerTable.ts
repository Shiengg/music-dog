import { CARD_GAMES, POKER_BLINDS, cardLabel, rank, suit, type Card, type CardSeatView, type CardTableView, type TableAction } from '../../shared/cardTable';
import type { ChatMessage } from '../../shared/protocol';

/**
 * Full-screen Texas Hold'em table. Everything is laid out on a fixed 1672×941 stage (the design's canvas)
 * that is scaled to fit the window, so positions below are design pixels.
 */
const W = 1672;
const H = 941;
const CX = 836;
const FELT_CENTER = { x: 836, y: 430 };
/** Your seat sits at the middle of the near rail; your bet goes on the felt just above it. */
const OWN_SEAT = { x: 836, y: 650 };
const OWN_FRONT = { x: 836, y: 528 };
const BOARD_X = [543, 663, 782, 900, 1018];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const EMOJIS = ['👍', '😂', '😮', '😎', '🔥', '🍀'];
const LOG_LINES = 4;
const BLINDS = POKER_BLINDS.small + ' / ' + POKER_BLINDS.big;
const WIN = /^\+/;

export type PokerHooks = {
  autoAction(call: number, chips: number): HTMLElement;
  act(action: TableAction): void;
  close(): void;
  expand(): void;
  expanded(): boolean;
  chat(text: string): void;
  /** The game/seat-count picker, or null when the table cannot be reconfigured right now. */
  configure(view: CardTableView): HTMLElement | null;
  /** Floating always-on-top window (Document Picture-in-Picture), where the browser supports it. */
  pip: { supported: boolean; isOpen(): boolean; toggle(): void };
};

type Point = { x: number; y: number };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function html(className: string, markup: string): HTMLDivElement {
  const node = el('div', className);
  node.innerHTML = markup;
  return node;
}

const chips = (value: number) => value.toLocaleString('vi-VN');

function hash(key: string): number {
  let value = 0;
  for (const char of key) value = (value * 31 + char.charCodeAt(0)) >>> 0;
  return value;
}

/* ---------- Table geometry: a stadium on the floor plane, seen through a fixed perspective camera ---------- */
const F = 1540, K = 2700, H0 = -2010, ZC = 1.1;
const project = (x: number, z: number, y = 0): [number, number] => [CX + F * x / z, H0 + (K - F * y) / z];

function stadium(a: number, rx: number, rz: number, y = 0, n = 90): string {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) { const t = -Math.PI / 2 + Math.PI * i / n; pts.push(project(a + rx * Math.cos(t), ZC + rz * Math.sin(t), y)); }
  for (let i = 0; i <= n; i++) { const t = Math.PI / 2 + Math.PI * i / n; pts.push(project(-a + rx * Math.cos(t), ZC + rz * Math.sin(t), y)); }
  return 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') + 'Z';
}

/** Seat centres on the rail: own seat first (bottom centre), the rest from bottom-right up and around to bottom-left, evenly by arc length. */
function seatSlots(n: number): Point[] {
  const at = (deg: number): Point => {
    const t = deg * Math.PI / 180, s = Math.sin(t), c = Math.cos(t);
    return { x: CX + c * (640 + 340 * Math.max(0, s)), y: 380 + s * (s > 0 ? 310 : 270) };
  };
  if (n <= 2) return [OWN_SEAT, at(-90)].slice(0, n);
  const samples: Point[] = [];
  const lengths = [0];
  for (let deg = 30; deg >= -210; deg -= 0.5) {
    const p = at(deg);
    if (samples.length) { const q = samples[samples.length - 1]; lengths.push(lengths[lengths.length - 1] + Math.hypot(p.x - q.x, p.y - q.y)); }
    samples.push(p);
  }
  const total = lengths[lengths.length - 1];
  const out: Point[] = [OWN_SEAT];
  let i = 0;
  for (let k = 0; k < n - 1; k++) {
    const target = (k / (n - 2)) * total;
    while (i < lengths.length - 1 && lengths[i + 1] < target) i++;
    out.push(samples[i]);
  }
  return out;
}

/* ---------- Static art ---------- */
function sceneMarkup(): string {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // A: half-length of the straight sides; RX/RZ: radii of the round ends (across / in depth).
  const A = 0.2, RX = 0.293, RZ = 0.1;
  const felt = stadium(A, RX, RZ, 0);
  const feltLine = stadium(A, RX - 0.04, RZ - 0.03, 0);
  const railIn = stadium(A, RX + 0.002, RZ + 0.002, 0.010);
  const railMid = stadium(A, RX + 0.022, RZ + 0.010, 0.016);
  const railOut = stadium(A, RX + 0.05, RZ + 0.019, 0.006);
  const apron = stadium(A, RX + 0.05, RZ + 0.019, -0.016);
  const floorShadow = stadium(A + 0.01, RX + 0.08, RZ + 0.045, -0.06);

  let city = '', lights = '', bokeh = '';
  for (let x = 440; x < 1250;) {
    const w = 26 + rnd() * 48, h = 60 + rnd() * 170, top = 225 - h, shade = 18 + Math.floor(rnd() * 14);
    city += `<rect x="${x.toFixed(0)}" y="${top.toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}" fill="rgb(${shade},${shade + 4},${shade + 26})"/>`;
    for (let yy = top + 8; yy < 210; yy += 9)
      for (let xx = x + 4; xx < x + w - 5; xx += 7)
        if (rnd() < 0.16) lights += `<rect x="${xx.toFixed(0)}" y="${yy.toFixed(0)}" width="3.5" height="4.5" opacity="${(0.45 + rnd() * 0.55).toFixed(2)}"/>`;
    x += w - 4;
  }
  for (let i = 0; i < 70; i++) {
    const bx = 450 + rnd() * 790, by = 128 + rnd() * 20, r = 1.5 + rnd() * 3.5;
    bokeh += `<circle cx="${bx.toFixed(0)}" cy="${by.toFixed(0)}" r="${r.toFixed(1)}" opacity="${(0.4 + rnd() * 0.6).toFixed(2)}"/>`;
  }
  const chair = (cx: number, top: number, w: number, h: number, tilt = 0) => `
    <g transform="rotate(${tilt} ${cx} ${top + h})">
      <path d="M${cx - w / 2} ${top + h} L${cx - w / 2 + 6} ${top + 18} Q${cx - w / 2 + 8} ${top} ${cx - w / 2 + 28} ${top} L${cx + w / 2 - 28} ${top} Q${cx + w / 2 - 8} ${top} ${cx + w / 2 - 6} ${top + 18} L${cx + w / 2} ${top + h}Z" fill="url(#pk-chair)"/>
      <path d="M${cx - w / 2 + 16} ${top + 10} L${cx + w / 2 - 16} ${top + 10}" stroke="rgba(255,220,180,.10)" stroke-width="3" stroke-linecap="round"/>
      ${[0, 1, 2, 3].map((i) => `<path d="M${cx - w / 2 + 22 + i * (w - 44) / 3} ${top + 18} L${cx - w / 2 + 22 + i * (w - 44) / 3} ${top + h - 6}" stroke="rgba(0,0,0,.35)" stroke-width="2"/>`).join('')}
    </g>`;
  const panels = (x0: number) => [...Array(8)].map((_, i) => `<rect x="${x0 + i * 55}" y="0" width="52" height="300" fill="${i % 2 ? '#192233' : '#171e2c'}"/>`).join('');
  const leaves = [...Array(14)].map((_, i) => {
    const a = -160 + i * 11 + rnd() * 8, len = 70 + rnd() * 60, r = a * Math.PI / 180;
    const x2 = 73 + Math.cos(r) * len, y2 = 195 + Math.sin(r) * len;
    return `<path d="M73 196 Q${(73 + x2) / 2 + 10} ${(196 + y2) / 2 - 20} ${x2.toFixed(0)} ${y2.toFixed(0)} Q${(73 + x2) / 2 - 6} ${(196 + y2) / 2 + 4} 73 196Z" fill="${i % 3 ? '#2f6b2e' : '#3f8a3a'}" opacity=".9"/>`;
  }).join('');

  return `
  <defs>
    <linearGradient id="pk-wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#101929"/><stop offset=".35" stop-color="#1b2133"/><stop offset="1" stop-color="#120b0e"/></linearGradient>
    <linearGradient id="pk-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1233"/><stop offset=".6" stop-color="#2a2252"/><stop offset="1" stop-color="#5a3550"/></linearGradient>
    <radialGradient id="pk-floor" cx=".5" cy=".55" r=".7"><stop offset="0" stop-color="#1d2438"/><stop offset=".5" stop-color="#22140f"/><stop offset="1" stop-color="#0c0708"/></radialGradient>
    <linearGradient id="pk-chair" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a3036"/><stop offset=".15" stop-color="#241d22"/><stop offset="1" stop-color="#0d0a0c"/></linearGradient>
    <radialGradient id="pk-felt" cx="836" cy="420" r="760" gradientUnits="userSpaceOnUse" gradientTransform="translate(836 420) scale(1 .5) translate(-836 -420)">
      <stop offset="0" stop-color="#14877e"/><stop offset=".45" stop-color="#0d6c64"/><stop offset=".8" stop-color="#094945"/><stop offset="1" stop-color="#032b30"/></radialGradient>
    <radialGradient id="pk-spot" cx="836" cy="430" r="520" gradientUnits="userSpaceOnUse" gradientTransform="translate(836 430) scale(1 .42) translate(-836 -430)">
      <stop offset="0" stop-color="#c9ffd9" stop-opacity=".22"/><stop offset=".55" stop-color="#9affc0" stop-opacity=".07"/><stop offset="1" stop-color="#9affc0" stop-opacity="0"/></radialGradient>
    <linearGradient id="pk-rail" x1="0" y1="200" x2="0" y2="740" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#0b1321"/><stop offset=".5" stop-color="#182433"/><stop offset="1" stop-color="#253043"/></linearGradient>
    <linearGradient id="pk-rail-hi" x1="0" y1="200" x2="0" y2="740" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#9a8a80" stop-opacity=".18"/><stop offset=".55" stop-color="#b8a090" stop-opacity=".12"/><stop offset="1" stop-color="#e8c8a8" stop-opacity=".40"/></linearGradient>
    <linearGradient id="pk-apron" x1="0" y1="560" x2="0" y2="770" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#101822"/><stop offset=".6" stop-color="#232535"/><stop offset="1" stop-color="#080c16"/></linearGradient>
    <linearGradient id="pk-trim" x1="60" y1="0" x2="1612" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ffe2a0"/><stop offset=".2" stop-color="#e2ad61"/><stop offset=".5" stop-color="#ac7945"/><stop offset=".8" stop-color="#e2ad61"/><stop offset="1" stop-color="#ffe2a0"/></linearGradient>
    <linearGradient id="pk-trim-fade" x1="0" y1="200" x2="0" y2="760" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff" stop-opacity=".25"/><stop offset=".55" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient>
    <mask id="pk-trim-mask"><rect width="${W}" height="${H}" fill="url(#pk-trim-fade)"/></mask>
    <radialGradient id="pk-vignette" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".75"/></radialGradient>
    <radialGradient id="pk-lamp"><stop offset="0" stop-color="#ffe2a0"/><stop offset=".3" stop-color="#ffb050" stop-opacity=".7"/><stop offset="1" stop-color="#ff9030" stop-opacity="0"/></radialGradient>
    <clipPath id="pk-felt-clip"><path d="${felt}"/></clipPath>
    <filter id="pk-blur4" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter>
    <filter id="pk-blur10" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="10"/></filter>
    <filter id="pk-blur25" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="25"/></filter>
    <filter id="pk-blur05"><feGaussianBlur stdDeviation=".6"/></filter>
    <filter id="pk-blur2"><feGaussianBlur stdDeviation="1.6"/></filter>
    <pattern id="pk-weave" width="5" height="5" patternUnits="userSpaceOnUse">
      <path d="M0 5L5 0" stroke="#fff" stroke-opacity=".055"/>
    </pattern>
    <filter id="pk-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#pk-wall)"/>
  <g opacity=".55">${panels(0)}${panels(1250)}</g>
  <rect x="440" y="0" width="810" height="230" fill="url(#pk-sky)"/>
  <g>${city}</g>
  <g fill="#ffd27a" opacity=".75" filter="url(#pk-blur05)">${lights}</g>
  <g fill="#ffbe6a" filter="url(#pk-blur2)">${bokeh}</g>
  <rect x="440" y="0" width="810" height="230" fill="#1a1238" opacity=".35"/><rect x="440" y="150" width="810" height="80" fill="#3a2030" opacity=".45"/>
  <g fill="#0f0a0d"><rect x="428" y="0" width="16" height="235"/><rect x="1246" y="0" width="16" height="235"/>
    <rect x="618" y="0" width="7" height="235"/><rect x="842" y="0" width="7" height="235"/><rect x="1060" y="0" width="7" height="235"/></g>
  <circle cx="406" cy="132" r="50" fill="url(#pk-lamp)" opacity=".55"/><rect x="400" y="112" width="12" height="44" rx="4" fill="#ffcf85"/>
  <circle cx="1278" cy="132" r="50" fill="url(#pk-lamp)" opacity=".55"/><rect x="1272" y="112" width="12" height="44" rx="4" fill="#ffcf85"/>
  <rect x="1505" y="95" width="167" height="175" fill="#1c110c"/>
  <rect x="1528" y="115" width="124" height="135" rx="6" fill="#120a07" stroke="#ffae4a" stroke-width="3" filter="url(#pk-glow)"/>
  <circle cx="1592" cy="185" r="70" fill="url(#pk-lamp)" opacity=".35"/>
  <path transform="translate(1557 150) scale(.72)" fill="#ffc363" filter="url(#pk-glow)" d="${SPADE}"/>
  <g><path d="M20 280 L36 200 L110 200 L124 280Z" fill="#2a1d18"/><ellipse cx="73" cy="200" rx="38" ry="7" fill="#1a110d"/>${leaves}</g>
  <path d="M0 260 L${W} 260 L${W} ${H} L0 ${H}Z" fill="url(#pk-floor)"/>
  ${chair(540, 158, 140, 95, -3)}${chair(1132, 158, 140, 95, 3)}${chair(320, 190, 130, 100, -12)}${chair(1340, 190, 130, 100, 12)}
  <g transform="translate(-40 290) rotate(-8)"><path d="M0 0 Q60 -10 110 20 L130 260 L0 280Z" fill="url(#pk-chair)"/></g>
  <g transform="translate(1712 290) scale(-1 1) rotate(-8)"><path d="M0 0 Q60 -10 110 20 L130 260 L0 280Z" fill="url(#pk-chair)"/></g>
  <path d="${floorShadow}" fill="#000" opacity=".85" filter="url(#pk-blur25)"/>
  <path d="${apron}" fill="url(#pk-apron)"/>
  <g mask="url(#pk-trim-mask)">
    <path d="${railOut}" fill="none" stroke="url(#pk-trim)" stroke-width="10" opacity=".55" filter="url(#pk-blur10)"/>
    <path d="${railOut}" fill="none" stroke="url(#pk-trim)" stroke-width="3"/></g>
  <path d="${railOut}" fill="url(#pk-rail)"/>
  <path d="${railMid}" fill="none" stroke="url(#pk-rail-hi)" stroke-width="16" filter="url(#pk-blur4)"/>
  <path d="${railMid}" fill="none" stroke="#f0d197" stroke-opacity=".44" stroke-width="2" stroke-dasharray="6 7"/>
  <g mask="url(#pk-trim-mask)"><path d="${railOut}" fill="none" stroke="#ffd7a6" stroke-opacity=".55" stroke-width="1.6"/></g>
  <path d="${railIn}" fill="none" stroke="#3a2a20" stroke-width="7"/>
  <path d="${railIn}" fill="none" stroke="#8a6a4a" stroke-opacity=".35" stroke-width="1.5" transform="translate(0 -2)"/>
  <path d="${felt}" fill="url(#pk-felt)"/>
  <g clip-path="url(#pk-felt-clip)">
    <rect x="100" y="200" width="1472" height="520" fill="url(#pk-weave)"/>
    <path d="${felt}" fill="url(#pk-spot)"/>
    <path d="${feltLine}" fill="none" stroke="#f4ddab" stroke-opacity=".36" stroke-width="2"/>
    <g class="pk-watermark" fill="#fff0c5" opacity=".34" text-anchor="middle" font-family="Georgia,serif">
      <text x="836" y="453" font-size="54" letter-spacing="15">LOUNGE</text>
      <text x="405" y="454" font-size="64">♠</text><text x="1267" y="454" font-size="64">♠</text>
    </g>
    <path d="${felt}" fill="none" stroke="#000" stroke-opacity=".75" stroke-width="44" filter="url(#pk-blur10)"/>
    <path d="${felt}" fill="none" stroke="#000" stroke-opacity=".6" stroke-width="10" filter="url(#pk-blur4)" transform="translate(0 4)"/>
  </g>
  <rect width="${W}" height="${H}" fill="url(#pk-vignette)" pointer-events="none"/>`;
}

const SPADE = 'M50 6C35 26 8 40 8 60c0 14 11 22 23 22 8 0 14-4 17-9-1 9-5 17-12 22h28c-7-5-11-13-12-22 3 5 9 9 17 9 12 0 23-8 23-22 0-20-27-34-42-54z';
/** Suit glyphs on a 100×100 box, indexed like `suit()`: ♠ ♣ ♦ ♥. */
const SUIT_PATHS = [
  SPADE,
  'M50 7a20 20 0 0 0-17 31 20 20 0 1 0 13 33c-1 9-5 17-11 23h30c-6-6-10-14-11-23a20 20 0 1 0 13-33A20 20 0 0 0 50 7z',
  'M50 3L88 50 50 97 12 50z',
  'M50 90C22 68 5 52 5 32 5 17 17 7 30 7c9 0 16 5 20 13 4-8 11-13 20-13 13 0 25 10 25 25 0 20-17 36-45 58z',
];

/** Shared gradients for chips and avatars, so repeated SVGs never carry duplicate ids. */
const DEFS = `<svg class="pk-defs" width="0" height="0" aria-hidden="true"><defs>
  <linearGradient id="pk-cside" x1="0" x2="1"><stop offset="0" stop-color="#7a0e10"/><stop offset=".35" stop-color="#d0262a"/><stop offset=".6" stop-color="#e2383a"/><stop offset="1" stop-color="#6e0c0e"/></linearGradient>
  <filter id="pk-cs" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.5"/></filter>
  <radialGradient id="pk-bgA" cx=".5" cy=".3" r=".8"><stop offset="0" stop-color="#3b5bd6"/><stop offset="1" stop-color="#101a4a"/></radialGradient>
  <radialGradient id="pk-skA" cx=".45" cy=".35" r=".75"><stop offset="0" stop-color="#c9c4bf"/><stop offset=".7" stop-color="#8a847e"/><stop offset="1" stop-color="#5a544f"/></radialGradient>
  <radialGradient id="pk-bgB" cx=".5" cy=".3" r=".8"><stop offset="0" stop-color="#2a8f4a"/><stop offset="1" stop-color="#0c3a1c"/></radialGradient>
  <radialGradient id="pk-skB" cx=".45" cy=".35" r=".75"><stop offset="0" stop-color="#ffb066"/><stop offset=".7" stop-color="#e2782c"/><stop offset="1" stop-color="#a24e16"/></radialGradient>
  <radialGradient id="pk-bgC" cx=".5" cy=".3" r=".8"><stop offset="0" stop-color="#6a5a8a"/><stop offset="1" stop-color="#241a34"/></radialGradient>
  <radialGradient id="pk-fuC" cx=".45" cy=".35" r=".7"><stop offset="0" stop-color="#f2b866"/><stop offset="1" stop-color="#b56f24"/></radialGradient>
  <radialGradient id="pk-bgD" cx=".5" cy=".3" r=".8"><stop offset="0" stop-color="#6b5c50"/><stop offset="1" stop-color="#231c18"/></radialGradient>
  <radialGradient id="pk-fuD" cx=".45" cy=".35" r=".7"><stop offset="0" stop-color="#e2d8cc"/><stop offset="1" stop-color="#8c7c6c"/></radialGradient>
  <radialGradient id="pk-bgE" cx=".5" cy=".3" r=".8"><stop offset="0" stop-color="#8a7a8a"/><stop offset="1" stop-color="#2c2430"/></radialGradient>
</defs></svg>`;

/** Avatar illustrations from the table design. The fox is always you; others get one by player id. */
const FOX = `<rect width="140" height="140" fill="url(#pk-bgB)"/>
  <path d="M10 140 Q14 96 70 92 Q126 96 130 140Z" fill="#2255c8"/><path d="M44 140 L56 104 L70 116 L84 104 L96 140Z" fill="#1a3f9a"/>
  <path d="M30 60 L32 14 L64 42Z" fill="#c9611f"/><path d="M38 50 L39 28 L54 42Z" fill="#3a1a0c"/>
  <path d="M110 60 L108 14 L76 42Z" fill="#c9611f"/><path d="M102 50 L101 28 L86 42Z" fill="#3a1a0c"/>
  <path d="M22 74 Q26 38 70 34 Q114 38 118 74 Q108 104 70 118 Q32 104 22 74Z" fill="url(#pk-skB)"/>
  <path d="M30 80 Q50 84 70 118 Q90 84 110 80 Q100 104 70 118 Q40 104 30 80Z" fill="#fff4e8"/>
  <path d="M44 70 Q54 64 62 70 Q54 74 44 70Z" fill="#1a1a1a"/><path d="M78 70 Q86 64 96 70 Q86 74 78 70Z" fill="#1a1a1a"/>
  <ellipse cx="70" cy="100" rx="6" ry="4.5" fill="#1a1a1a"/><path d="M64 108 Q70 112 77 106" stroke="#1a1a1a" stroke-width="2.2" fill="none" stroke-linecap="round"/>`;
const OTHERS = [
  `<rect width="140" height="140" fill="url(#pk-bgA)"/>
  <path d="M28 52 L30 18 L58 38Z" fill="#6a645f"/><path d="M34 44 L35 26 L50 38Z" fill="#2a2624"/>
  <path d="M112 52 L110 18 L82 38Z" fill="#6a645f"/><path d="M106 44 L105 26 L90 38Z" fill="#2a2624"/>
  <path d="M14 140 Q18 50 70 34 Q122 50 126 140Z" fill="url(#pk-skA)"/>
  <path d="M24 70 Q48 56 70 70 Q92 56 116 70 Q112 90 92 90 Q78 88 70 80 Q62 88 48 90 Q28 90 24 70Z" fill="#1c1a19"/>
  <rect x="32" y="64" width="32" height="16" rx="6" fill="#050507"/><rect x="76" y="64" width="32" height="16" rx="6" fill="#050507"/>
  <rect x="62" y="68" width="16" height="4" fill="#050507"/>
  <path d="M37 68 L50 68" stroke="#fff" stroke-opacity=".5" stroke-width="2"/><path d="M81 68 L94 68" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>
  <path d="M48 140 Q46 104 70 98 Q94 104 92 140Z" fill="#efebe6"/>
  <ellipse cx="70" cy="100" rx="8" ry="5.5" fill="#151312"/><path d="M62 112 Q70 117 80 110" stroke="#151312" stroke-width="2.6" fill="none" stroke-linecap="round"/>`,
  `<rect width="140" height="140" fill="url(#pk-bgC)"/>
  <path d="M30 58 L36 14 L64 40Z" fill="#c98432"/><path d="M38 50 L40 24 L56 40Z" fill="#f7d8b0"/>
  <path d="M110 58 L104 14 L76 40Z" fill="#c98432"/><path d="M102 50 L100 24 L84 40Z" fill="#f7d8b0"/>
  <path d="M22 140 Q20 70 70 34 Q120 70 118 140Z" fill="url(#pk-fuC)"/>
  <path d="M40 140 Q36 96 70 84 Q104 96 100 140Z" fill="#fbf1e0"/>
  <ellipse cx="54" cy="74" rx="5" ry="4.5" fill="#24160c"/><ellipse cx="88" cy="74" rx="5" ry="4.5" fill="#24160c"/>
  <circle cx="55.5" cy="72.5" r="1.4" fill="#fff"/><circle cx="89.5" cy="72.5" r="1.4" fill="#fff"/>
  <ellipse cx="71" cy="94" rx="8" ry="5.5" fill="#1d120b"/><path d="M62 104 Q71 111 80 104" stroke="#1d120b" stroke-width="2.6" fill="none" stroke-linecap="round"/>`,
  `<rect width="140" height="140" fill="url(#pk-bgD)"/>
  <path d="M26 62 L32 16 L62 40Z" fill="#9c8a78"/><path d="M114 62 L108 16 L78 40Z" fill="#9c8a78"/>
  <path d="M18 140 Q16 66 70 36 Q124 66 122 140Z" fill="url(#pk-fuD)"/>
  <path d="M58 40 L62 54 M70 36 L70 54 M82 40 L78 54" stroke="#6e5e50" stroke-width="3" stroke-linecap="round"/>
  <path d="M30 60 L110 60 L106 76 Q96 84 84 78 L76 68 L64 68 L56 78 Q44 84 34 76Z" fill="#0c0c10"/>
  <path d="M40 64 L52 64" stroke="#fff" stroke-opacity=".45" stroke-width="2"/><path d="M86 64 L98 64" stroke="#fff" stroke-opacity=".45" stroke-width="2"/>
  <path d="M64 90 L70 96 L76 90Z" fill="#c9787c"/>
  <path d="M70 96 Q64 104 56 100 M70 96 Q76 104 84 100" stroke="#5a4c40" stroke-width="2" fill="none"/>
  <path d="M28 90 L52 94 M28 98 L52 98 M112 90 L88 94 M112 98 L88 98" stroke="#f4efe8" stroke-width="1.4"/>`,
  `<rect width="140" height="140" fill="url(#pk-bgE)"/>
  <path d="M24 140 Q20 40 70 30 Q120 40 116 140 L100 140 L98 84 L42 84 L40 140Z" fill="#17121c"/>
  <path d="M30 140 Q44 110 70 112 Q96 110 110 140Z" fill="#d8d0e0"/>
  <ellipse cx="70" cy="80" rx="30" ry="34" fill="#ffe3d2"/>
  <path d="M38 76 Q40 38 70 36 Q100 38 102 76 Q92 58 84 50 Q78 64 66 52 Q58 66 48 56 Q42 66 38 76Z" fill="#17121c"/>
  <ellipse cx="58" cy="84" rx="6.5" ry="8" fill="#3a2a3e"/><ellipse cx="82" cy="84" rx="6.5" ry="8" fill="#3a2a3e"/>
  <ellipse cx="58" cy="86" rx="4" ry="5" fill="#7a5a8a"/><ellipse cx="82" cy="86" rx="4" ry="5" fill="#7a5a8a"/>
  <circle cx="60" cy="81" r="2" fill="#fff"/><circle cx="84" cy="81" r="2" fill="#fff"/>
  <path d="M50 75 Q58 72 65 76 M75 76 Q82 72 90 75" stroke="#17121c" stroke-width="2" fill="none"/>
  <ellipse cx="49" cy="96" rx="5" ry="2.6" fill="#ff9ea0" opacity=".5"/><ellipse cx="91" cy="96" rx="5" ry="2.6" fill="#ff9ea0" opacity=".5"/>
  <path d="M66 103 Q70 105 74 103" stroke="#b55a5a" stroke-width="1.8" fill="none" stroke-linecap="round"/>`,
];

const ICON = {
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"><path d="M4 6.5h16M4 12h16M4 17.5h16"/></svg>',
  pip: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><rect x="11.5" y="11.5" width="7" height="5.5" rx="1" fill="#fff"/></svg>',
  unpip: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M15 9l-5 5M10 9.5V14h4.5"/></svg>',
  exit: '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="M13 4H5v16h8"/><path d="M13 4l6 2v12l-6 2z" fill="#fff"/><path d="M3 12h7M8 9.5l2.5 2.5L8 14.5"/></svg>',
  chat: '<svg width="38" height="38" viewBox="0 0 24 24"><path fill="#fff" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><circle cx="8" cy="10.5" r="1.4" fill="#222"/><circle cx="12" cy="10.5" r="1.4" fill="#222"/><circle cx="16" cy="10.5" r="1.4" fill="#222"/></svg>',
  emoji: '<svg width="40" height="40" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#fff"/><circle cx="8.6" cy="9.6" r="1.5" fill="#222"/><circle cx="15.4" cy="9.6" r="1.5" fill="#222"/><path d="M7 13.5q5 5.5 10 0" fill="#222"/></svg>',
  spade: `<svg width="26" height="26" viewBox="0 0 100 100"><path fill="#fff" d="${SPADE}"/></svg>`,
  chip: '<svg width="26" height="26" viewBox="0 0 26 26"><circle cx="13" cy="13" r="11.5" fill="#d8262a" stroke="#fff" stroke-width="3" stroke-dasharray="4 3.6"/><circle cx="13" cy="13" r="6" fill="#fff"/><circle cx="13" cy="13" r="4" fill="#d8262a"/></svg>',
};

/** A stack of casino chips drawn as stacked cylinders, `n` chips high. */
function chipStack(n: number, r = 17): HTMLElement {
  const ry = r * 0.46, t = 5.5, w = r * 2 + 8, h = n * t + ry * 2 + 10, cx = w / 2, base = h - ry - 4;
  let g = `<ellipse cx="${cx}" cy="${base + 3}" rx="${r + 3}" ry="${ry + 3}" fill="#000" opacity=".55" filter="url(#pk-cs)"/>`;
  for (let i = 0; i < n; i++) {
    const y = base - i * t;
    g += `<path d="M${cx - r} ${y - t} L${cx - r} ${y} A${r} ${ry} 0 0 0 ${cx + r} ${y} L${cx + r} ${y - t}Z" fill="url(#pk-cside)"/>`;
    for (let k = -2; k <= 2; k++) {
      const xs = cx + r * Math.sin(k * 0.62) * 0.92, ww = 4.2 * Math.cos(k * 0.62);
      g += `<rect x="${(xs - ww / 2).toFixed(1)}" y="${(y - t + 0.6).toFixed(1)}" width="${ww.toFixed(1)}" height="${(t + 1.8).toFixed(1)}" fill="#f4f4f4"/>`;
    }
    g += `<path d="M${cx - r} ${y} A${r} ${ry} 0 0 0 ${cx + r} ${y}" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="1"/>`;
  }
  const ty = base - n * t;
  g += `<ellipse cx="${cx}" cy="${ty}" rx="${r}" ry="${ry}" fill="#d8262a"/>
    <ellipse cx="${cx}" cy="${ty}" rx="${r - 1.5}" ry="${ry - 0.8}" fill="none" stroke="#fff" stroke-width="3.2" stroke-dasharray="4.2 4.4"/>
    <ellipse cx="${cx}" cy="${ty}" rx="${r * 0.58}" ry="${ry * 0.58}" fill="#b81c20" stroke="#fff" stroke-opacity=".85" stroke-width="1.2"/>
    <ellipse cx="${cx - r * 0.2}" cy="${ty - ry * 0.25}" rx="${r * 0.5}" ry="${ry * 0.35}" fill="#fff" opacity=".18"/>`;
  const node = html('pk-chips', `<svg width="${w}" height="${h}" aria-hidden="true">${g}</svg>`);
  node.style.width = w + 'px';
  node.style.height = h + 'px';
  return node;
}

/** Chips grow with the amount but stay short enough to read: 1 chip per doubling of the big blind. */
const stackHeight = (amount: number, max = 6) => Math.max(1, Math.min(max, Math.ceil(Math.log2(Math.max(1, amount / POKER_BLINDS.big)) + 1)));

function cardFace(card: Card, className = ''): HTMLElement {
  const glyph = `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="${SUIT_PATHS[suit(card)]}"/></svg>`;
  const node = html('pk-card' + (suit(card) > 1 ? ' pk-red' : '') + (className ? ' ' + className : ''),
    `<span class="pk-rk">${RANKS[rank(card) - 2]}</span><span class="pk-sm">${glyph}</span><span class="pk-big">${glyph}</span>`);
  node.setAttribute('role', 'img');
  node.setAttribute('aria-label', cardLabel(card));
  return node;
}

type LogKind = 'dealer' | 'player' | 'me';

export class PokerTable {
  readonly root = el('div', 'pk-root');
  private readonly stage = el('div', 'pk-stage');
  // Keep artwork and in-flight deals mounted when only the action bar changes.
  private readonly play = el('div', 'pk-play');
  private readonly board = el('div', 'pk-board');
  private readonly places = new Map<number, { key: string; seat: HTMLElement; front: HTMLElement | null }>();
  private slots: Point[] = [];
  private handKey = '';
  private readonly layer = el('div', 'pk-layer');
  private readonly chatbox = el('div', 'pk-chatbox');
  private readonly log = el('div', 'pk-log');
  private readonly chatForm = el('form', 'pk-chat-form');
  private readonly chatInput = el('input', 'pk-chat-input');
  private readonly emojiBar = el('div', 'pk-emoji-bar');
  private view: CardTableView | null = null;
  private seenHand = new Set<Card>();
  private menuOpen = false;
  private raise = 0;

  constructor(private readonly hooks: PokerHooks) {
    const scene = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    scene.classList.add('pk-scene');
    scene.setAttribute('viewBox', `0 0 ${W} ${H}`);
    scene.setAttribute('aria-hidden', 'true');
    scene.innerHTML = sceneMarkup();

    // Persistent pieces: the chat log keeps its lines and the input keeps what you typed across table updates.
    const chatbox = this.chatbox;
    this.log.setAttribute('role', 'log');
    this.log.setAttribute('aria-label', 'Nhật ký bàn');
    this.chatInput.type = 'text';
    this.chatInput.maxLength = 300;
    this.chatInput.placeholder = 'Nhắn cả phòng…';
    this.chatInput.setAttribute('aria-label', 'Tin nhắn');
    this.chatForm.hidden = true;
    this.chatForm.append(this.chatInput);
    this.chatForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const text = this.chatInput.value.trim();
      if (text) this.hooks.chat(text);
      this.chatInput.value = '';
      this.closeChat();
    });
    chatbox.append(this.log, this.chatForm);

    const chatTool = this.tool('pk-tool pk-tool-chat', ICON.chat, 'Nhắn tin', () => {
      this.emojiBar.hidden = true;
      if (this.chatForm.hidden) this.openChat(); else this.closeChat();
    });
    const emojiTool = this.tool('pk-tool pk-tool-emoji', ICON.emoji, 'Biểu cảm', () => {
      this.closeChat();
      this.emojiBar.hidden = !this.emojiBar.hidden;
    });
    this.emojiBar.hidden = true;
    for (const emoji of EMOJIS) {
      this.emojiBar.append(this.tool('pk-emoji', emoji, 'Gửi ' + emoji, () => {
        this.hooks.chat(emoji);
        this.emojiBar.hidden = true;
      }));
    }
    const exit = this.tool('pk-btn pk-exit', ICON.exit, 'Rời bàn', () => this.hooks.close());

    this.stage.innerHTML = DEFS;
    this.stage.prepend(scene);
    this.play.addEventListener('animationend', (event) => {
      if (event.target instanceof HTMLElement && (event.animationName === 'pk-deal' || event.animationName === 'pk-reveal')) {
        event.target.classList.remove('pk-dealt', 'pk-reveal');
      }
    });
    this.play.append(this.board);
    this.stage.append(this.play, this.layer, chatbox, chatTool, emojiTool, this.emojiBar, exit);
    this.root.append(this.stage);
  }

  /** Esc closes the innermost popover first; returns true when it handled the key. */
  dismiss(): boolean {
    if (!this.chatForm.hidden) { this.closeChat(); return true; }
    if (!this.emojiBar.hidden) { this.emojiBar.hidden = true; return true; }
    if (this.menuOpen) { this.menuOpen = false; if (this.view) this.render(this.view); return true; }
    return false;
  }

  /** Scale the design stage to fit the panel, letterboxed. */
  fit(): void {
    const width = this.root.clientWidth, height = this.root.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(width / W, height / H);
    this.stage.style.transform = `translate(${((width - W * scale) / 2).toFixed(1)}px, ${((height - H * scale) / 2).toFixed(1)}px) scale(${scale.toFixed(4)})`;
  }

  /** A room chat line, shown in the table log. */
  chat(msg: ChatMessage): void {
    const own = this.view?.ownSeat === null || this.view?.ownSeat === undefined ? null : this.view.seats[this.view.ownSeat].id;
    this.addLog(msg.kind === 'system' ? 'dealer' : msg.memberId && msg.memberId === own ? 'me' : 'player', msg.kind === 'system' ? 'Phòng' : msg.name, msg.text);
  }

  render(view: CardTableView): void {
    if (this.view?.revision !== view.revision) this.raise = 0;
    this.narrate(this.view, view);
    this.view = view;
    const { seats, ownSeat, active, round, options } = view;
    const yourTurn = active && round?.turn === ownSeat && options.actions.length > 0;
    this.root.classList.toggle('pk-your-turn', yourTurn);
    this.root.classList.toggle('pk-has-board', !!round?.center.length);
    this.layer.replaceChildren();

    this.topBar(view);

    // Keep the local player on the near rail.
    const n = seats.length;
    if (this.slots.length !== n) {
      this.slots = seatSlots(n);
      for (const place of this.places.values()) {
        place.seat.remove();
        place.front?.remove();
      }
      this.places.clear();
    }
    const slots = this.slots;
    const base = ownSeat ?? 0;
    const slotOf = (seat: number) => slots[(seat - base + n) % n];
    const scale = n <= 6 ? 1 : n <= 8 ? 0.84 : 0.72;
    for (const seat of seats) {
      const at = slotOf(seat.seat);
      // Your seat has the near rail to itself, so it keeps full size even at a crowded table.
      const size = seat.seat === ownSeat ? 1 : scale;
      const key = JSON.stringify([ownSeat, active, seat, round?.dealer === seat.seat,
        round?.turn === seat.seat, round?.result.find(entry => entry.seat === seat.seat)?.text]);
      const prev = this.places.get(seat.seat);
      if (prev?.key === key) continue;
      const node = this.seat(view, seat, at, size);
      if (prev) prev.seat.replaceWith(node);
      else this.play.append(node);
      prev?.front?.remove();
      const front = this.front(seat, seat.seat === ownSeat ? OWN_FRONT : {
        x: at.x + (FELT_CENTER.x - at.x) * 0.45,
        y: at.y + (FELT_CENTER.y - at.y) * 0.44,
      });
      if (front) {
        front.style.setProperty('--s', String(size));
        this.play.append(front);
      }
      this.places.set(seat.seat, { key, seat: node, front });
    }

    // Centre of the felt: pot above the board.
    if (round?.pot !== undefined && !(round.result.length && !active)) {
      const pot = el('div', 'pk-pill pk-pot');
      pot.append(chipStack(1, 14), el('span', '', 'POT'), el('b', '', chips(round.pot)));
      this.layer.append(pot);
    }
    if (round) {
      let order = 0;
      BOARD_X.forEach((x, i) => {
        const card = round.center[i];
        const old = this.board.children[i] as HTMLElement | undefined;
        if (old?.dataset.card === String(card)) return;
        const node = card === undefined ? el('div', 'pk-card pk-slot') : cardFace(card, 'pk-reveal');
        node.dataset.card = String(card);
        node.style.setProperty('--i', String(order++));
        node.style.left = x + 'px';
        if (old) old.replaceWith(node);
        else this.board.append(node);
      });
    } else {
      this.board.replaceChildren();
      const canSit = ownSeat === null && seats.some((seat) => !seat.occupied);
      this.layer.append(el('div', 'pk-pill pk-hint', canSit ? 'Chọn một ghế trống để ngồi' : ownSeat !== null ? 'Đủ người và sẵn sàng là chia bài' : 'Bàn đang đủ người'));
    }

    const handKey = JSON.stringify([ownSeat, view.hand, view.options.handName]);
    if (handKey !== this.handKey) {
      this.handKey = handKey;
      this.play.querySelector('.pk-hole')?.remove();
      if (ownSeat !== null && view.hand.length) this.hole(view, slotOf(ownSeat));
      else this.seenHand.clear();
    }
    this.controls(view, yourTurn);
  }

  private tool(className: string, markup: string, label: string, run: () => void): HTMLButtonElement {
    const button = el('button', className);
    button.type = 'button';
    button.innerHTML = markup;
    button.setAttribute('aria-label', label);
    button.title = label;
    button.addEventListener('click', run);
    return button;
  }

  private button(className: string, label: string, run: () => void, disabled = false, focus?: string): HTMLButtonElement {
    const button = el('button', className, label);
    button.type = 'button';
    button.disabled = disabled;
    if (focus) button.dataset.focus = focus;
    button.addEventListener('click', run);
    return button;
  }

  private openChat(): void {
    this.chatForm.hidden = false;
    this.chatbox.classList.add('pk-chatting');
    this.chatInput.focus({ preventScroll: true });
  }

  private closeChat(): void {
    this.chatForm.hidden = true;
    this.chatbox.classList.remove('pk-chatting');
    this.chatInput.blur();
  }

  private topBar(view: CardTableView): void {
    const { seats, ownSeat, active, round } = view;
    const menuBody = el('div', 'pk-menu');
    const config = this.menuOpen ? this.hooks.configure(view) : null;
    if (config) menuBody.append(config);
    if (ownSeat !== null) {
      const leave = this.button('pk-menu-item', active ? 'Rời ghế (bỏ ván)' : 'Rời ghế', () => this.hooks.act({ type: 'leave' }), false, 'leave');
      menuBody.append(leave);
    }
    if (menuBody.childElementCount || (!active && seats.every(seat => !seat.occupied))) {
      const menu = this.tool('pk-btn pk-menu-btn', ICON.menu, 'Tùy chọn bàn', () => {
        this.menuOpen = !this.menuOpen;
        this.render(view);
        this.layer.querySelector<HTMLElement>('.pk-menu select, .pk-menu button')?.focus({ preventScroll: true });
      });
      menu.dataset.focus = 'menu';
      menu.setAttribute('aria-expanded', String(this.menuOpen));
      this.layer.append(menu);
      if (this.menuOpen) this.layer.append(menuBody);
    } else this.menuOpen = false;

    if (!this.hooks.pip.isOpen()) {
      const large = this.hooks.expanded();
      const path = large ? 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6' : 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6';
      const expand = this.tool('pk-btn pk-expand',
        `<svg viewBox="0 0 24 24" style="fill:none;stroke:currentColor;stroke-width:2"><path d="${path}"/></svg>`,
        large ? 'Thu nhỏ bàn' : 'Phóng to bàn', this.hooks.expand);
      expand.dataset.focus = 'expand';
      this.layer.append(expand);
    }
    if (this.hooks.pip.supported) {
      const floating = this.hooks.pip.isOpen();
      const label = floating ? 'Đưa bàn về trang' : 'Cửa sổ nổi: vừa chơi vừa làm việc khác';
      const pip = this.tool('pk-btn pk-pip', floating ? ICON.unpip : ICON.pip, label, () => this.hooks.pip.toggle());
      pip.dataset.focus = 'pip';
      this.layer.append(pip);
    }

    if (active && round?.phase) {
      const street = el('div', 'pk-street', round.phase);
      street.setAttribute('role', 'status');
      this.layer.append(street);
    }
    const info = el('div', 'pk-info');
    const occupied = seats.filter((seat) => seat.id).length;
    const ready = seats.filter((seat) => seat.id && seat.ready).length + '/' + view.capacity + ' sẵn sàng';
    const status = round?.phase && active
      ? round.phase + (round.turn === null ? '' : ' · ' + (round.turn === ownSeat ? 'Lượt của bạn' : 'Lượt ' + (seats[round.turn].name || 'ghế ' + (round.turn + 1))))
      : round?.phase ? round.phase + ' · ' + ready : 'Chờ ván mới · ' + ready;
    const spade = html('pk-info-icon', ICON.spade);
    const seatsText = occupied + '/' + view.capacity + ' ghế' + (ownSeat === null ? ' · Đang xem' : '');
    info.append(spade, el('div', 'pk-info-title', CARD_GAMES.poker.name), el('div', 'pk-info-line', 'Mù: ' + BLINDS + ' · ' + seatsText));
    const statusLine = el('div', 'pk-info-line pk-info-status', status);
    statusLine.title = status;
    info.append(statusLine);
    this.layer.append(info);
  }

  private seat(view: CardTableView, seat: CardSeatView, at: Point, scale: number): HTMLElement {
    const { ownSeat, active, round } = view;
    const node = el('div', 'pk-seat');
    node.dataset.seat = String(seat.seat);
    node.style.left = at.x.toFixed(1) + 'px';
    node.style.top = at.y.toFixed(1) + 'px';
    node.style.setProperty('--s', String(scale));
    const own = seat.seat === ownSeat;
    const inward = at.x < CX - 60 ? 'right' : 'left';

    // Empty, or held only until the hand ends by someone who has left (the server hides their name).
    if (!seat.occupied || !seat.id) {
      const canSit = !(seat.occupied || active || ownSeat !== null);
      const wrap = canSit
        ? this.button('pk-sit', '', () => this.hooks.act({ type: 'sit', seat: seat.seat }), false, 'seat-' + seat.seat)
        : el('div', 'pk-sit pk-sit-off');
      const text = canSit ? 'Ngồi' : seat.occupied ? 'Đã rời' : 'Trống';
      wrap.setAttribute('aria-label', 'Ghế ' + (seat.seat + 1) + ' · ' + text);
      wrap.append(el('span', 'pk-av pk-av-empty', String(seat.seat + 1)), el('span', 'pk-plate', text));
      node.classList.add('pk-seat-empty');
      node.append(wrap);
      return node;
    }

    const turn = active && round?.turn === seat.seat;
    const result = round?.result.find((entry) => entry.seat === seat.seat);
    const won = Boolean(result && WIN.test(result.text));
    node.classList.toggle('pk-me', own);
    node.classList.toggle('pk-turn', turn);
    node.classList.toggle('pk-folded', Boolean(active && seat.folded));
    node.classList.toggle('pk-won', won);

    const avatar = el('div', 'pk-av');
    const art = own ? FOX : OTHERS[hash(seat.id ?? seat.name) % OTHERS.length];
    avatar.innerHTML = `<div class="pk-in"><svg viewBox="0 0 140 140" aria-hidden="true">${art}</svg></div>`;
    if (round?.dealer === seat.seat) {
      const puck = el('span', 'pk-dealer', 'D');
      puck.title = 'Chia bài';
      avatar.append(puck);
    }
    if (!active && seat.id && seat.ready) avatar.append(html('pk-ready', '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>'));

    const plate = el('div', 'pk-plate');
    const name = el('div', 'pk-nm', own ? 'Bạn' : seat.name);
    name.title = seat.name;
    plate.append(name, el('div', 'pk-st', chips(seat.chips ?? 0)));
    node.append(avatar, plate);
    // Face-down cards tuck against the avatar, on the side away from the chip stack.
    if (active && seat.count && !own && !seat.folded && !seat.revealed?.length) {
      const backs = el('div', 'pk-backs pk-backs-' + (inward === 'left' ? 'right' : 'left'));
      backs.setAttribute('aria-hidden', 'true');
      for (let i = 0; i < Math.min(seat.count, 2); i++) backs.append(el('div', 'pk-card pk-back'));
      node.append(backs);
    }
    if (seat.chips) {
      const stack = chipStack(Math.min(4, stackHeight(seat.chips, 4)));
      stack.classList.add('pk-stack', 'pk-stack-' + inward);
      node.append(stack);
    }

    const tag = result ? result.text : active && seat.folded ? 'Bỏ bài'
      : active && seat.chips === 0 ? 'Tất tay' : '';
    if (tag) {
      const badge = el('span', 'pk-tag' + (won ? ' pk-tag-won' : ''), tag);
      badge.title = tag;
      node.append(badge);
    }

    node.setAttribute('aria-label', [
      'Ghế ' + (seat.seat + 1), round?.dealer === seat.seat ? 'Chia bài' : '', own ? 'Bạn' : seat.name,
      (seat.chips ?? 0) + ' chip', seat.committed ? 'Đã cược ' + seat.committed : '', turn ? 'Đang tới lượt' : '', tag,
    ].filter(Boolean).join(' · '));
    node.setAttribute('role', 'group');
    return node;
  }

  /** On the felt in front of a seat: shown cards and this street's bet. */
  private front(seat: CardSeatView, at: Point): HTMLElement | null {
    const front = el('div', 'pk-front');
    front.style.left = at.x.toFixed(1) + 'px';
    front.style.top = at.y.toFixed(1) + 'px';
    if (seat.revealed?.length) {
      const shown = el('div', 'pk-shown');
      for (const card of seat.revealed) shown.append(cardFace(card));
      front.append(shown);
    }
    if (seat.committed && !seat.revealed?.length) {
      const bet = el('div', 'pk-bet');
      bet.append(chipStack(stackHeight(seat.committed), 19), el('span', 'pk-pill pk-bet-amount', chips(seat.committed)));
      front.append(bet);
    }
    return front.childElementCount ? front : null;
  }

  /** Your two cards, face up and flat beside your avatar so they read at a glance. */
  private hole(view: CardTableView, at: Point): void {
    const fresh = view.hand.filter((card) => !this.seenHand.has(card));
    this.seenHand = new Set(view.hand);
    const wrap = el('div', 'pk-hole');
    wrap.setAttribute('aria-label', 'Bài của bạn');
    wrap.setAttribute('role', 'group');
    const n = view.hand.length;
    view.hand.forEach((card, i) => {
      const node = cardFace(card);
      const offset = i - (n - 1) / 2;
      node.style.left = (at.x + 92 + i * 116) + 'px';
      node.style.top = (at.y - 62 + Math.abs(offset) * 4) + 'px';
      node.style.setProperty('--rz', (offset * 5) + 'deg');
      const order = fresh.indexOf(card);
      if (order >= 0) { node.classList.add('pk-dealt'); node.style.setProperty('--i', String(order)); }
      wrap.append(node);
    });
    if (view.options.handName) {
      const name = el('span', 'pk-pill pk-hand-name', view.options.handName);
      name.style.left = (at.x + 92 + (n * 116 - 8) / 2) + 'px';
      name.style.top = (at.y - 112) + 'px';
      wrap.append(name);
    }
    this.play.append(wrap);
  }

  /** Bottom-right: bet slider, amount, and the three action buttons (or ready/deal between hands). */
  private controls(view: CardTableView, yourTurn: boolean): void {
    const { seats, ownSeat, active, options, round } = view;
    if (ownSeat === null) return;
    const self = seats[ownSeat];

    if (!active) {
      const occupied = seats.filter((seat) => seat.id).length;
      const canDeal = occupied >= view.capacity && seats.every((seat) => seat.ready);
      const readyLabel = self.chips === 0 ? 'Nhận chip' : self.ready ? 'Hủy sẵn sàng' : 'Sẵn sàng';
      this.layer.append(
        this.button('pk-act pk-fold', 'Rời ghế', () => this.hooks.act({ type: 'leave' }), false, 'leave-bar'),
        this.button('pk-act pk-check', readyLabel, () => this.hooks.act({ type: 'ready' }), false, 'ready'),
        this.button('pk-act pk-bet-btn', 'Chia bài', () => this.hooks.act({ type: 'start' }), !canDeal, 'start'),
      );
      return;
    }

    if (!yourTurn && options.call !== undefined) {
      this.layer.append(this.hooks.autoAction(options.call, self.chips!));
      return;
    }
    const actions = yourTurn ? options.actions : [];
    const move = (type: 'fold' | 'check' | 'call' | 'allIn') => this.hooks.act({ type: 'move', revision: view.revision, move: { type } });
    const canRaise = actions.includes('raise') && options.minRaise !== undefined && options.maxRaise !== undefined;
    const min = options.minRaise ?? 0, max = options.maxRaise ?? 0;
    if (canRaise) this.raise = Math.max(min, Math.min(max, this.raise || min));
    const raiseWord = !options.call && options.minRaise === POKER_BLINDS.big ? 'Cược' : 'Tố';

    if (!yourTurn) {
      const who = round?.turn === null || round?.turn === undefined ? '' : seats[round.turn]?.name || 'ghế ' + (round.turn + 1);
      if (who && !self.folded) this.layer.append(el('div', 'pk-pill pk-waiting', 'Đang chờ ' + who + '…'));
    }

    // Slider + amount, only when a raise is open to you.
    let betAmount: HTMLElement | null = null;
    let betLabel: HTMLElement | null = null;
    const amountInput = el('input', 'pk-amount');
    const slider = el('input', 'pk-slider');
    const syncRaise = (value: number) => {
      this.raise = Math.max(min, Math.min(max, Math.round(value) || min));
      slider.value = amountInput.value = String(this.raise);
      slider.style.setProperty('--p', (max > min ? (this.raise - min) / (max - min) * 100 : 100) + '%');
      if (betAmount) betAmount.textContent = chips(this.raise);
      if (betLabel) betLabel.textContent = this.raise === max ? 'Tất tay' : raiseWord;
    };
    if (canRaise) {
      const box = el('div', 'pk-sliderbox');
      slider.type = 'range';
      slider.min = String(min);
      slider.max = String(max);
      slider.step = '1';
      slider.dataset.focus = 'raise-slider';
      slider.setAttribute('aria-label', 'Kéo để chọn mức ' + raiseWord.toLowerCase());
      slider.addEventListener('input', () => syncRaise(slider.valueAsNumber));
      const minus = this.button('pk-pm pk-minus', '−', () => syncRaise(this.raise - POKER_BLINDS.big), false, 'raise-minus');
      const plus = this.button('pk-pm pk-plus', '+', () => syncRaise(this.raise + POKER_BLINDS.big), false, 'raise-plus');
      minus.setAttribute('aria-label', 'Giảm');
      plus.setAttribute('aria-label', 'Tăng');
      box.append(minus, slider, plus);
      amountInput.type = 'number';
      amountInput.min = String(min);
      amountInput.max = String(max);
      amountInput.dataset.focus = 'raise-amount';
      amountInput.setAttribute('aria-label', 'Tổng chip sau khi ' + raiseWord.toLowerCase());
      amountInput.addEventListener('change', () => syncRaise(amountInput.valueAsNumber));
      this.layer.append(box, amountInput);
      const call = options.call ?? 0;
      const target = max - (self.chips ?? 0) + call;
      for (const fraction of [0.5, 1]) {
        const amount = target + Math.round(((round?.pot ?? 0) + call) * fraction);
        if (amount < min || amount > max) continue;
        const label = fraction === 1 ? 'Pot' : '½ pot';
        this.layer.append(this.button('pk-amount pk-preset', label, () => syncRaise(amount), false, 'preset-' + fraction));
      }
    }

    const fold = this.button('pk-act pk-fold', 'Bỏ bài', () => move('fold'), !actions.includes('fold'), 'act-fold');
    const calling = actions.includes('call');
    const check = this.button('pk-act pk-check', calling ? 'Theo' : 'Xem', () => move(calling ? 'call' : 'check'),
      !calling && !actions.includes('check'), calling ? 'act-call' : 'act-check');
    if (calling) check.append(el('small', '', chips(options.call ?? 0)));

    const bet = el('button', 'pk-act pk-bet-btn');
    bet.type = 'button';
    bet.dataset.focus = 'act-bet';
    betLabel = el('span', '', canRaise ? raiseWord : actions.includes('allIn') ? 'Tất tay' : 'Cược');
    const small = el('small');
    small.append(html('pk-chip-icon', ICON.chip));
    betAmount = el('span', '', canRaise ? chips(this.raise) : actions.includes('allIn') ? chips(self.chips ?? 0) : '—');
    small.append(betAmount);
    bet.append(betLabel, small);
    bet.disabled = !canRaise && !actions.includes('allIn');
    bet.addEventListener('click', () => {
      if (canRaise && !(this.raise === max && actions.includes('allIn'))) {
        this.hooks.act({ type: 'move', revision: view.revision, move: { type: 'raise', amount: this.raise } });
      } else move('allIn');
    });
    if (canRaise) syncRaise(this.raise);
    this.layer.append(fold, check, bet);
  }

  private addLog(kind: LogKind, name: string, text: string): void {
    const line = el('div', 'pk-line');
    line.append(el('span', 'pk-who pk-who-' + kind, name + ':'), document.createTextNode(' ' + text));
    line.title = name + ': ' + text;
    this.log.append(line);
    while (this.log.childElementCount > LOG_LINES * 3) this.log.firstElementChild?.remove();
  }

  /** Turn table updates into dealer lines: a new hand, each street, and who won. */
  private narrate(prev: CardTableView | null, next: CardTableView): void {
    if (next.mode !== 'poker' || !prev || prev.mode !== 'poker') return;
    const round = next.round, before = prev.round;
    if (next.active && !prev.active) {
      this.menuOpen = false;
      this.addLog('dealer', 'Nhà cái', 'Ván mới · Mù ' + BLINDS);
    }
    else if (round && before && next.active && round.phase !== before.phase && round.center.length > before.center.length) {
      this.addLog('dealer', 'Nhà cái', round.phase + ': ' + round.center.slice(before.center.length).map(cardLabel).join(' '));
    }
    if (round?.result.length && !before?.result.length) {
      for (const entry of round.result) {
        const seat = next.seats[entry.seat];
        this.addLog('dealer', 'Nhà cái', (entry.seat === next.ownSeat ? 'Bạn' : seat?.name || 'Ghế ' + (entry.seat + 1)) + ' ' + entry.text);
      }
    }
  }
}
