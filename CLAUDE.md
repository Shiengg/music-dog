# CLAUDE.md

Dự án **Lounge** (thư mục `music-dog`): phòng nghe nhạc chung 3D. Client Three.js + Vite, server Express + Socket.IO (TypeScript). Chi tiết tính năng và deploy xem `README.md`.

## Quy tắc quan trọng nhất: dùng skill Three.js để làm game

Mọi việc liên quan tới game/3D/đồ họa/UI trong game của project này **phải dùng bộ skill `threejs-*`** đã cài ở `.claude/skills/` (phiên bản khoá trong `skills-lock.json`). Không tự làm theo thói quen khi đã có skill phù hợp.

**Điểm vào mặc định:** gọi skill `threejs-game-director` (qua Skill tool) cho bất kỳ yêu cầu build / nâng cấp / polish / ship game ở mức tổng thể. Director sẽ định tuyến sang các skill còn lại. Với sửa nhỏ, nạp thẳng skill chuyên biệt tương ứng:

| Việc cần làm | Skill |
| --- | --- |
| Vòng lặp chơi, level, entity, input, camera, va chạm/physics, game feel | `threejs-gameplay-systems` |
| Nâng cấp hình ảnh: model procedural, vật liệu PBR, ánh sáng, shader, LOD, scorecard | `threejs-aaa-graphics-builder` |
| VFX: skill/spell, nổ, trail, shield, portal, hậu kỳ optical | `threejs-aaa-vfx-builder` |
| HUD, menu, overlay, chat/queue panel, responsive, touch | `threejs-game-ui-designer` |
| Canvas trắng, lỗi render/shader/NaN, tối ưu draw call, FPS, bundle | `threejs-debug-profiler` |
| Playtest, QA mobile, screenshot, kiểm tra pixel canvas, build release | `threejs-qa-release` |
| Sinh model 3D (nhân vật, props, rig, animation) qua Tripo | `threejs-3d-generator` |
| Sinh ảnh 2D (concept, texture, sky, icon, logo) qua Gemini | `threejs-image-generator` |
| Sinh âm thanh (SFX, nhạc, ambience, voice) qua ElevenLabs | `threejs-audio-generator` |

Cách dùng:
- Chỉ nạp skill/reference khi bắt đầu đúng phase đó, đừng dồn tất cả vào context từ đầu.
- Yêu cầu nhỏ → chỉ đụng đúng phần được hỏi, không kéo cả pipeline "premium".
- Khi báo cáo, nói rõ skill/reference nào đã thật sự nạp và những gì đã chạy/quan sát được; việc nào không chạy được thì nói thẳng.
- Với việc lớn, ghi tiến độ vào `artifacts/game-progress.md` (thư mục `artifacts/` đã được gitignore) và đọc lại sau khi bị gián đoạn.
- Các skill sinh asset (3D/ảnh/âm thanh) cần API key riêng (Tripo, Gemini, ElevenLabs): hỏi người dùng hoặc đọc từ `.env` (đã gitignore), không hard-code, không commit.

## Lệnh thường dùng

```bash
npm run dev            # Vite web :5188 + server :3001 (thêm ?debug vào URL để xem sync/draw call)
npm run typecheck      # tsc --noEmit
npm test               # vitest (tests/unit)
npm run test:e2e       # playwright (tests/e2e)
npm run build          # typecheck + vite build
npm start              # chạy production 1 process (cổng 3001)
npm run inspect:canvas # scripts/inspect-threejs-canvas.mjs: đo pixel canvas để QA hình ảnh
```

## Cấu trúc

- `src/client/` — game & UI phía trình duyệt
  - `world/` cảnh lounge, sân khấu, hiệu ứng; `entities/` nhân vật, phụ kiện, emote; `game/LoungeGame.ts` vòng lặp chính
  - `media/` đồng bộ phát nhạc (YouTube/SoundCloud, SyncEngine); `net/` socket + ClockSync; `ui/` HUD/panel
- `src/server/` — Express + Socket.IO, quản lý phòng (RAM, không DB)
- `src/shared/` — giao thức và kiểu dùng chung client/server
- `src/core/Loop.ts` — vòng lặp
- `tests/unit`, `tests/e2e` — vitest / playwright

## Quy ước

- Ngôn ngữ giao tiếp và UI: tiếng Việt.
- TypeScript strict; chạy `npm run typecheck` và `npm test` trước khi báo xong.
- Server là nguồn sự thật cho đồng hồ phát nhạc (`startedAt`); không tin sự kiện `ended` từ client.
- Thay đổi hình ảnh/gameplay phải được kiểm chứng trong trình duyệt thật (skill `threejs-qa-release`), không chỉ typecheck.
- Chạy 1 instance server (phòng lưu trong RAM).
