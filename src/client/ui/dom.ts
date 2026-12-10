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
