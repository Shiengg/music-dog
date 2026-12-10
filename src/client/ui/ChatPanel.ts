import { AVATAR_COLORS, readableColor, type ChatMessage, type Member } from '../../shared/protocol';
import { $, el } from './dom';

export class ChatPanel {
  private readonly list = $<HTMLOListElement>('#chat-list');
  private readonly input = $<HTMLInputElement>('#chat-input');
  private readonly seen = new Set<string>();
  private colors = new Map<string, string>();

  constructor(private readonly onSend: (text: string) => Promise<boolean>) {
    $<HTMLFormElement>('#chat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (!text) {
        this.input.blur();
        return;
      }
      if (await this.onSend(text)) this.input.value = '';
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.input.blur();
    });
    window.addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (e.key !== 'Enter' || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON') return;
      if ($('#hud').hidden) return;
      e.preventDefault();
      $('#chat-panel').classList.add('open');
      this.input.focus();
    });
  }

  setMembers(members: Member[]): void {
    for (const m of members) this.colors.set(m.id, readableColor(AVATAR_COLORS[m.look.color] ?? AVATAR_COLORS[0]));
  }

  reset(history: ChatMessage[]): void {
    this.list.replaceChildren();
    this.seen.clear();
    for (const m of history) this.add(m);
  }

  add(msg: ChatMessage): void {
    if (this.seen.has(msg.id)) return;
    this.seen.add(msg.id);
    const li = el('li');
    if (msg.kind === 'system') {
      li.appendChild(el('span', 'sys', msg.text));
    } else {
      const who = el('span', 'who', msg.name);
      who.style.color = (msg.memberId && this.colors.get(msg.memberId)) || '#ffb347';
      li.append(who, document.createTextNode(msg.text));
    }
    const atBottom = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 40;
    this.list.appendChild(li);
    while (this.list.children.length > 120) this.list.firstElementChild?.remove();
    if (atBottom || msg.kind === 'user') this.list.scrollTop = this.list.scrollHeight;
  }
}
