import type { PoolGroup } from '../../shared/pool';

const label = { solids: 'Bi trơn', stripes: 'Bi sọc' };

export function setPoolBadge(element: HTMLElement, group: PoolGroup | null): void {
  element.hidden = group === null;
  if (group === null) {
    delete element.dataset.poolGroup;
    element.textContent = '';
  } else {
    element.dataset.poolGroup = group;
    element.textContent = label[group];
  }
}
