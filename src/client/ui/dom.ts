export function $<T extends HTMLElement = HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Missing element ${selector}`);
  return el;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function toast(message: string, kind: 'info' | 'error' | 'ok' = 'info', ms = 3800): void {
  const host = $('#toasts');
  const t = el('div', `toast ${kind}`, message);
  host.appendChild(t);
  while (host.children.length > 3) host.firstElementChild?.remove();
  setTimeout(() => t.remove(), ms);
}

/** Copy the app's stylesheets into another same-origin document, e.g. a Document Picture-in-Picture window. */
export function copyStyles(doc: Document): void {
  for (const sheet of [...document.styleSheets]) {
    try {
      const style = doc.createElement('style');
      style.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\n');
      doc.head.appendChild(style);
    } catch {
      if (!sheet.href) continue;
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      doc.head.appendChild(link);
    }
  }
}

/** Shared by the room and picture-in-picture players. */
export function showProgress(fill: HTMLElement, pos: HTMLElement, dur: HTMLElement,
  ratio: number, elapsed: string, total: string): void {
  const transform = `scaleX(${Math.min(1, Math.max(0, ratio))})`;
  if (fill.style.transform !== transform) fill.style.transform = transform;
  if (pos.textContent !== elapsed) pos.textContent = elapsed;
  if (dur.textContent !== total) dur.textContent = total;
}
