import type { QueueItem, SearchHit } from '../../shared/protocol';
import { looksLikeLink, sourceLabel } from '../../shared/media';
import { fmt } from '../world/StageScreen';
import { $, el } from './dom';

export class QueuePanel {
  private readonly list = $<HTMLOListElement>('#queue-list');
  private readonly input = $<HTMLInputElement>('#add-url');
  private readonly button = $<HTMLButtonElement>('#add-btn');
  private readonly panel = $('#queue-panel');
  private readonly results = $<HTMLOListElement>('#search-list');
  private readonly resultsTitle = $('#search-title');
  /** Ignore answers to searches that were replaced or closed meanwhile. */
  private searchSeq = 0;
  private selfId = '';
  /** Host or current DJ: may remove any item and move items to the front. */
  private canManage = false;
  private items: QueueItem[] = [];
  private rows = new Map<string, { signature: string; node: HTMLElement }>();

  constructor(
    private readonly onAdd: (url: string) => Promise<boolean>,
    private readonly onRemove: (itemId: string) => void,
    private readonly onPromote: (itemId: string) => void = () => {},
    private readonly onSearch: (q: string) => Promise<SearchHit[] | null> = async () => null,
    private readonly onRemoveBatch: (batchId: string) => void = () => {},
  ) {
    $<HTMLFormElement>('#add-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (!text) return;
      if (looksLikeLink(text)) void this.addLink(text);
      else void this.search(text);
    });
    this.input.addEventListener('input', () => {
      this.button.textContent = looksLikeLink(this.input.value) ? 'Thêm' : 'Tìm';
      if (!this.input.value.trim()) this.closeSearch();
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.panel.classList.contains('searching')) {
        e.stopPropagation();
        this.closeSearch();
      }
    });
    $('#search-close').addEventListener('click', () => {
      this.closeSearch();
      this.input.value = '';
      this.button.textContent = 'Tìm';
    });
  }

  private async addLink(url: string): Promise<void> {
    this.setBusy(true);
    try {
      if (await this.onAdd(url)) {
        this.input.value = '';
        this.button.textContent = 'Tìm';
      }
    } finally {
      this.setBusy(false);
    }
  }

  private async search(q: string): Promise<void> {
    const seq = ++this.searchSeq;
    this.panel.classList.add('searching');
    this.resultsTitle.textContent = `Đang tìm “${q}”…`;
    this.results.replaceChildren();
    this.setBusy(true);
    let hits: SearchHit[] | null;
    try {
      hits = await this.onSearch(q);
    } finally {
      if (seq === this.searchSeq) this.setBusy(false);
    }
    if (seq !== this.searchSeq) return;
    if (!hits) {
      this.closeSearch();
      return;
    }
    this.resultsTitle.textContent = hits.length ? `Kết quả cho “${q}”` : `Không thấy bài nào cho “${q}”`;
    this.results.replaceChildren(...hits.map((hit) => this.renderHit(hit)));
    this.results.scrollTop = 0;
  }

  private renderHit(hit: SearchHit): HTMLLIElement {
    const li = el('li', 'queue-item search-hit');
    const img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.src = `https://i.ytimg.com/vi/${hit.mediaId}/mqdefault.jpg`;
    const text = el('div', 'qi-text');
    text.appendChild(el('span', 'qi-title', hit.title));
    text.lastElementChild!.setAttribute('title', hit.title);
    text.appendChild(el('span', 'qi-sub', [hit.author, hit.live ? '🔴 Trực tiếp' : fmt(hit.duration)].filter(Boolean).join(' · ')));
    const add = el('button', 'icon-btn hit-add', '+');
    add.type = 'button';
    add.title = 'Thêm vào hàng đợi';
    add.setAttribute('aria-label', `Thêm ${hit.title} vào hàng đợi`);
    const pick = async () => {
      if (add.disabled) return;
      add.disabled = true;
      add.textContent = '…';
      const ok = await this.onAdd(`https://www.youtube.com/watch?v=${hit.mediaId}`);
      add.textContent = ok ? '✓' : '+';
      add.disabled = ok;
      li.classList.toggle('added', ok);
    };
    add.addEventListener('click', (e) => {
      e.stopPropagation();
      void pick();
    });
    li.addEventListener('click', () => void pick());
    li.append(img, text, add);
    return li;
  }

  private closeSearch(): void {
    this.searchSeq++;
    this.panel.classList.remove('searching');
    this.results.replaceChildren();
    this.setBusy(false);
  }

  private setBusy(busy: boolean): void {
    this.button.disabled = busy;
    if (busy) this.button.textContent = '…';
    else this.button.textContent = looksLikeLink(this.input.value) ? 'Thêm' : 'Tìm';
  }

  setIdentity(selfId: string, canManage: boolean): void {
    if (this.selfId === selfId && this.canManage === canManage) return;
    this.selfId = selfId;
    this.canManage = canManage;
    this.render(this.items);
  }

  render(items: QueueItem[]): void {
    this.items = items;
    $('#queue-count').textContent = String(items.length);
    $('#queue-empty').hidden = items.length > 0;
    // Tracks from one pasted playlist get a header (at their first one) to drop them all at once.
    const batchSize = new Map<string, number>();
    for (const q of items) if (q.batch) batchSize.set(q.batch.id, (batchSize.get(q.batch.id) ?? 0) + 1);
    const headed = new Set<string>();
    const next = new Map<string, { signature: string; node: HTMLElement }>();
    const place = (key: string, signature: string, create: () => HTMLElement) => {
      const previous = this.rows.get(key);
      const row = previous?.signature === signature ? previous : { signature, node: create() };
      next.set(key, row);
    };
    items.forEach((item, index) => {
      const batch = item.batch;
      const count = batch && batchSize.get(batch.id);
      if (batch && count && count > 1 && !headed.has(batch.id)) {
        headed.add(batch.id);
        place('batch:' + batch.id, JSON.stringify([batch.title, count, item.addedByName, item.addedBy === this.selfId]),
          () => this.batchHeader(batch.id, batch.title, count, item));
      }
      const promote = this.canManage && index > 0;
      const signature = JSON.stringify([item.title, item.thumbnail, item.source, !!item.live, !!item.audio,
        item.addedByName, item.addedBy === this.selfId, promote]);
      place('item:' + item.id, signature, () => this.trackRow(item, promote));
    });
    for (const [key, row] of this.rows) {
      if (next.get(key) !== row) row.node.remove();
    }
    let cursor = this.list.firstElementChild;
    for (const { node } of next.values()) {
      if (node !== cursor) this.list.insertBefore(node, cursor);
      else cursor = cursor.nextElementSibling;
    }
    this.rows = next;
  }

  private trackRow(item: QueueItem, promote: boolean): HTMLElement {
    const li = el('li', 'queue-item');
    const img = el('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    if (item.thumbnail) img.src = item.thumbnail;
    const text = el('div', 'qi-text');
    text.appendChild(el('span', 'qi-title', item.title));
    const sub = el('span', 'qi-sub');
    sub.append(el('span', `src ${item.source}`, sourceLabel(item.source)));
    if (item.live) sub.append(el('span', 'src live', 'TRỰC TIẾP'));
    if (item.audio) {
      const chip = el('span', 'src mix-ready', 'AutoMix');
      chip.title = 'Đã phân tích nhịp, sẵn sàng phối chuyển bài';
      sub.append(chip);
    }
    sub.append(document.createTextNode(` · ${item.addedByName}`));
    text.appendChild(sub);
    li.append(img, text);
    const actions = el('div', 'qi-actions');
    if (promote) {
      const up = el('button', 'icon-btn', '⬆');
      up.type = 'button';
      up.title = 'Phát bài này tiếp theo';
      up.setAttribute('aria-label', `Đưa ${item.title} lên đầu`);
      up.addEventListener('click', () => this.onPromote(item.id));
      actions.appendChild(up);
    }
    {
      // Anyone can drop a track that hasn't played yet (the room sees who did).
      const rm = el('button', 'icon-btn', '✕');
      rm.type = 'button';
      rm.title = item.addedBy === this.selfId ? 'Bỏ bài của bạn' : `Bỏ bài này (${item.addedByName} chọn)`;
      rm.setAttribute('aria-label', `Bỏ ${item.title} khỏi hàng đợi`);
      rm.addEventListener('click', () => this.onRemove(item.id));
      actions.appendChild(rm);
    }
    li.appendChild(actions);
    return li;
  }

  private batchHeader(id: string, title: string, count: number, first: QueueItem): HTMLElement {
    const li = el('li', 'queue-batch');
    const text = el('div', 'qb-text');
    text.appendChild(el('span', 'qb-title', `📃 ${title}`));
    text.appendChild(el('span', 'qb-sub', `${count} bài · ${first.addedByName}`));
    const rm = el('button', 'btn btn-small qb-remove', 'Bỏ cả playlist');
    rm.type = 'button';
    rm.title = first.addedBy === this.selfId ? 'Bỏ hết các bài còn lại của playlist này' : `Bỏ hết ${count} bài (${first.addedByName} chọn)`;
    rm.setAttribute('aria-label', `Bỏ cả playlist ${title} khỏi hàng đợi`);
    rm.addEventListener('click', () => this.onRemoveBatch(id));
    li.append(text, rm);
    return li;
  }
}
