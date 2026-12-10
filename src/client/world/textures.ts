import * as THREE from 'three';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function finish(c: HTMLCanvasElement, repeat = 1, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Seeded so the floor looks identical for everyone in the room. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function woodFloorTexture(): { map: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  const [c, g] = canvas(1024, 1024);
  const [rc, rg] = canvas(512, 512);
  const r = rng(7);
  const plankH = 1024 / 8;
  for (let row = 0; row < 8; row++) {
    let x = -r() * 400;
    while (x < 1024) {
      const len = 260 + r() * 340;
      const tone = 0.82 + r() * 0.22;
      const base = [116 * tone, 72 * tone, 48 * tone];
      g.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
      g.fillRect(x, row * plankH, len, plankH);
      // grain streaks
      for (let i = 0; i < 26; i++) {
        const y = row * plankH + r() * plankH;
        g.strokeStyle = `rgba(${40 + r() * 30},${20 + r() * 20},${10},${0.08 + r() * 0.12})`;
        g.lineWidth = 1 + r() * 2.5;
        g.beginPath();
        g.moveTo(x, y);
        g.bezierCurveTo(x + len * 0.3, y + (r() - 0.5) * 8, x + len * 0.7, y + (r() - 0.5) * 8, x + len, y);
        g.stroke();
      }
      // seams
      g.fillStyle = 'rgba(25,12,8,0.85)';
      g.fillRect(x, row * plankH, 3, plankH);
      x += len;
    }
    g.fillStyle = 'rgba(25,12,8,0.9)';
    g.fillRect(0, row * plankH, 1024, 3);
  }
  rg.fillStyle = '#8a8a8a';
  rg.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 900; i++) {
    const v = 110 + r() * 60;
    rg.fillStyle = `rgba(${v},${v},${v},0.35)`;
    rg.fillRect(r() * 512, r() * 512, 30 + r() * 120, 2);
  }
  return { map: finish(c, 3), rough: finish(rc, 3, false) };
}

export function rugTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(1024, 1024);
  const cx = 512;
  const rings = ['#3a1f4d', '#5b2a6e', '#c2416b', '#f08a4b', '#5b2a6e', '#2c1840', '#f5c26b', '#3a1f4d'];
  for (let i = 0; i < rings.length; i++) {
    g.fillStyle = rings[i];
    g.beginPath();
    g.arc(cx, cx, 512 - i * 52, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(255,220,180,0.35)';
  g.lineWidth = 4;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * 120, cx + Math.sin(a) * 120);
    g.lineTo(cx + Math.cos(a) * 300, cx + Math.sin(a) * 300);
    g.stroke();
  }
  // fibre noise
  const r = rng(11);
  for (let i = 0; i < 16000; i++) {
    g.fillStyle = `rgba(0,0,0,${r() * 0.12})`;
    g.fillRect(r() * 1024, r() * 1024, 2, 2);
  }
  const t = finish(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function wallTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#2a1d33';
  g.fillRect(0, 0, 512, 512);
  const r = rng(3);
  for (let i = 0; i < 6000; i++) {
    g.fillStyle = `rgba(255,255,255,${r() * 0.025})`;
    g.fillRect(r() * 512, r() * 512, 2, 2);
  }
  // vertical slats
  for (let x = 0; x < 512; x += 64) {
    g.fillStyle = 'rgba(0,0,0,0.28)';
    g.fillRect(x, 0, 4, 512);
    g.fillStyle = 'rgba(255,255,255,0.04)';
    g.fillRect(x + 4, 0, 2, 512);
  }
  return finish(c, 2);
}

export function neonSignTexture(text: string, color: string): THREE.CanvasTexture {
  const [c, g] = canvas(1024, 256);
  g.clearRect(0, 0, 1024, 256);
  g.font = 'italic 700 150px "Brush Script MT", "Segoe Script", cursive';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = color;
  for (const blur of [60, 30, 12]) {
    g.shadowBlur = blur;
    g.fillStyle = color;
    g.fillText(text, 512, 132);
  }
  g.shadowBlur = 4;
  g.fillStyle = '#fff6fb';
  g.fillText(text, 512, 132);
  const t = finish(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function cityWindowTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  const sky = g.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, '#120a2a');
  sky.addColorStop(0.6, '#3b1a4a');
  sky.addColorStop(1, '#ff7a59');
  g.fillStyle = sky;
  g.fillRect(0, 0, 512, 512);
  const r = rng(21);
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(255,255,255,${r() * 0.8})`;
    g.fillRect(r() * 512, r() * 200, 1.5, 1.5);
  }
  let x = 0;
  while (x < 512) {
    const w = 30 + r() * 60;
    const h = 120 + r() * 260;
    g.fillStyle = `rgb(${14 + r() * 14},${10 + r() * 10},${28 + r() * 20})`;
    g.fillRect(x, 512 - h, w, h);
    for (let wy = 512 - h + 8; wy < 500; wy += 12) {
      for (let wx = x + 5; wx < x + w - 6; wx += 9) {
        if (r() < 0.38) {
          g.fillStyle = r() < 0.7 ? 'rgba(255,214,140,0.9)' : 'rgba(140,200,255,0.85)';
          g.fillRect(wx, wy, 4, 6);
        }
      }
    }
    x += w + 2;
  }
  const t = finish(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

export function radialTexture(inner = 'rgba(0,0,0,0.55)', outer = 'rgba(0,0,0,0)'): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Soft pool of light (white, alpha 0 at the rim) with a lamp-like falloff: bright core, long tail.
 * Tinted and blended additively, it stands in for a small point light on static surfaces.
 */
export function lightPoolTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (let i = 0; i <= 8; i++) {
    const r = i / 8;
    const k = (1 - r) * (1 - r) * (1 - r * 0.35); // ~quadratic falloff, smooth to zero at the edge
    grad.addColorStop(r, `rgba(255,255,255,${k.toFixed(3)})`);
  }
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function fabricTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    g.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
    g.fillRect(0, y, 256, 1);
  }
  for (let x = 0; x < 256; x += 3) {
    g.fillStyle = 'rgba(0,0,0,0.05)';
    g.fillRect(x, 0, 1, 256);
  }
  return finish(c, 2, false);
}
