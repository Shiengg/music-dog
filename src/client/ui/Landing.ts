import { customAlphabet } from 'nanoid';
import { $ } from './dom';

const roomId = customAlphabet('23456789abcdefghjkmnpqrstuvwxyz', 8);

/** Extract a room id from a pasted code or full invite link. */
export function parseRoomInput(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  const m = v.match(/\/r\/([A-Za-z0-9_-]{4,32})/);
  const id = m ? m[1] : v;
  return /^[A-Za-z0-9_-]{4,32}$/.test(id) ? id : null;
}

export class Landing {
  private readonly root = $('#landing');

  /** `created`: a brand-new room from the button, as opposed to a typed code. */
  constructor(onGo: (roomId: string, created: boolean) => void) {
    $('#create-room').addEventListener('click', () => onGo(roomId(), true));
    $<HTMLFormElement>('#join-code-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $<HTMLInputElement>('#join-code');
      const id = parseRoomInput(input.value);
      if (id) onGo(id, false);
      else input.setCustomValidity('Mã phòng không hợp lệ');
      input.reportValidity();
      setTimeout(() => input.setCustomValidity(''), 1500);
    });
  }

  show(visible: boolean): void {
    this.root.hidden = !visible;
  }
}
