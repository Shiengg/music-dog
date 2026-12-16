# Lounge — phòng nghe nhạc chung 3D

Mở link là vào phòng lounge 3D. Mỗi người là một nhân vật, ai **tìm tên bài** (YouTube) hoặc dán link **YouTube** / **SoundCloud** thì cả phòng cùng nghe một bài, cùng một đoạn. Có chat bong bóng trên đầu, khung chat, hàng đợi, vote skip và màn hình lớn trên sân khấu.

## Chạy local

```bash
npm install
npm run dev          # web http://127.0.0.1:5188  +  server :3001 (Vite proxy /socket.io)
```

Mở `http://127.0.0.1:5188`, bấm **Tạo phòng mới**, rồi gửi link `/r/<mã>` cho anh em.
Thêm `?debug` vào URL để xem độ lệch đồng bộ, clock offset và số draw call.

Chọn **Gọn nhẹ** để dùng bàn đĩa 2D. Trình duyệt nhớ lựa chọn và giữ bài đang phát khi đổi
chế độ. YouTube hiện video phía trên bàn đĩa. SoundCloud dùng bàn đĩa cỡ lớn.

### Cho anh em ngoài mạng LAN vào nhanh (chưa deploy)

```bash
npm run build && npm start                  # 1 process, cổng 3001
cloudflared tunnel --url http://localhost:3001   # hoặc: ngrok http 3001
```

## Deploy (Railway / Render / Fly…)

Trang [music-dog.vercel.app](https://music-dog.vercel.app/) dùng Vercel cho frontend và
Docker cùng Tailscale Funnel cho backend. `vercel.json` cấu hình URL và các tuyến của backend.

Một service Node duy nhất, serve cả frontend lẫn WebSocket.

- **Render (khuyên dùng):** repo đã có `render.yaml` (Docker, gói Free, vùng Singapore, health check `/health`). Đẩy code lên GitHub → Render Dashboard → **New → Blueprint** → chọn repo → Deploy. Gói Free ngủ sau 15 phút không có ai; người mở link đầu tiên chờ ~30–60s.
- Health check: `GET /health` → `{"ok":true,"uptime":…,"rooms":…,"people":…}` (chỉ đếm, không lộ mã phòng).
- Build: `npm ci && npm run build`
- Start: `npm start` (đọc biến `PORT`)
- Hoặc dùng `Dockerfile` có sẵn.

Phòng lưu trong RAM (không cần DB): restart server là mất phòng. Phòng trống quá 10 phút cũng bị xoá; ai mở lại link cũ sẽ thấy **"Phòng đã đóng"** kèm nút về trang chủ để tạo phòng mới. Chỉ nút **Tạo phòng mới** mới mở được phòng; riêng người đang ở trong phòng mà rớt mạng (hoặc server vừa restart) dưới 10 phút thì tự vào lại được. Chạy **1 instance**; nếu scale nhiều instance thì cần sticky session + Redis adapter.

## Cách hoạt động

- Không stream lại audio. Mỗi máy tự phát bằng player nhúng chính chủ (YouTube IFrame API, SoundCloud Widget). Server giữ "đồng hồ chung" (`startedAt`), client đo lệch giờ với server theo kiểu NTP, mỗi giây so vị trí phát và tự seek hoặc chỉnh tốc độ để khớp.
- Server quyết định chuyển bài theo duration, không tin sự kiện `ended` của client.
- Bài lỗi nhúng (YouTube 101/150…) chỉ bị bỏ qua khi **quá nửa phòng** cùng không phát được, để một trình duyệt lỗi không làm skip cả phòng.
- AutoMix: gần hết bài, bài tiếp theo được báo trước 4 giây rồi vào dần trong lúc bài cũ nhỏ dần (hai "deck" player trên mỗi máy).
- Vote skip cần **>50%** người online. Người thêm bài có thể tự bỏ bài của mình. Chủ phòng (người vào đầu tiên) và DJ được pause, seek, skip, xoá và xếp lại bài.

## Nhân vật

Màn "Chọn nhân vật" có 9 màu (gồm da đen) và 4 ô phụ kiện phối tuỳ ý, hoặc bấm **🎲 Ngẫu nhiên**:

- **Mũ**: mũ len, nón kết, tai nghe, vương miện, nón tai bèo, cao bồi, mũ ảo thuật, nón tiệc, mũ Noel, hào quang, vòng hoa, sừng quỷ, nơ.
- **Mặt**: kính râm, kính tròn, kính tim, kính sao, kính trượt tuyết, ria mép.
- **Cổ**: khăn quàng, dây chuyền, nơ cổ, cà vạt, bandana, vòng hoa Hawaii.
- **Lưng**: balo, cánh thiên thần, áo choàng, guitar, jetpack, bóng bay.

Cánh, áo choàng, khăn, hào quang, lửa jetpack và bóng bay đều có chuyển động.

## Điều khiển

- Mở **Cài đặt đồ họa** bằng biểu tượng bánh răng hoặc phím **Esc**. Chọn **Thấp**, **Trung bình** hoặc **Cao** cho phòng 3D, rồi đặt giới hạn riêng **30**, **60** hoặc **90 FPS**. Bật **Chế độ gọn nhẹ** để dùng trình phát và mâm đĩa. Trình duyệt ghi nhớ lựa chọn. Khi máy không theo kịp, phòng giảm độ nét trước, vẫn giữ ánh sáng và bóng đổ. Nếu vẫn chậm và bạn chưa tự chọn mức nào, phòng tự chuyển xuống **Thấp** và báo cho bạn biết.
- Góc nhìn thứ ba sau lưng nhân vật, trước màn hình khổ lớn trên sân khấu.
- **Kéo chuột** (hoặc vuốt một ngón) để xoay camera, **← / →** để xoay nhanh, **cuộn chuột** (hoặc chụm hai ngón) để zoom.
- **Click hoặc chạm** (không kéo) lên sàn để đi tới đó, hoặc dùng **WASD** / phím mũi tên. W luôn đi theo hướng camera đang nhìn.
- **Space** để nhảy trong phòng 3D, kể cả khi đang di chuyển (gõ chat thì Space vẫn là dấu cách). Trên điện thoại bấm nút **Nhảy lên ⤒**.
- Ngồi ở một trong hai sofa hai bên sân khấu để xem TV cùng nhóm ở chế độ rạp phim. Mỗi TV có hàng đợi riêng. Bấm **☰** để mở hàng đợi và điều khiển TV đang xem. Đứng dậy hoặc bấm **Về sân khấu** để quay lại nhạc chính.
- **Enter** để chat, **Esc** để thoát ô chat.
- **F7** mở vòng động tác (kiểu GTA), chọn bằng phím **1–8** hoặc click, **0** để dừng. Trên điện thoại bấm nút **💃 Nhảy**.
  - Lặp đến khi bạn di chuyển: Nhảy lắc lư, Xoay hip-hop, Breakdance, Robot, Quẩy.
  - Chạy một lần: Vẫy tay, Vỗ tay, Nhảy cẫng.
  - Mọi người trong phòng đều thấy, kể cả người vào sau.
- **E** để tương tác với thứ ở gần (trên điện thoại bấm vào nút gợi ý hiện ra):
  - lại gần **sofa / ghế bar / ghế bành** → **E** để ngồi, **E** (hoặc đi) để đứng dậy;
  - lại gần **mép sân khấu** → **E** để nhảy lên sân khấu: nhân vật tự quay xuống khán giả và quẩy; trên sân khấu đi lại tự do, **E** để xuống;
  - đứng sau **bàn DJ** trên sân khấu → **E** để làm DJ (mỗi lúc 1 người), **E** hoặc đi khỏi bàn để nhường;
  - lại gần **hàng ghế rạp phim** (giữa phòng, phía sau, biển "cinema") → **E** để ngồi xem: màn hình sân khấu phóng to tràn cửa sổ, viền siêu mỏng, xung quanh tối đi; hàng đợi, chat, điều khiển gom vào một nút ☰ nổi mờ ở góc trên phải (bấm để mở dạng lớp trong suốt, Esc hoặc bấm vào màn hình để ẩn); máy chỉ vẽ 15 khung hình/giây cho mát máy; **E**, **Esc** hoặc đi để đứng dậy;
  - đứng ở **quầy bar** (góc phải, biển "bar") hoặc ngồi ghế bar → **E** để gọi đồ uống.
- **F** để đấm (nút **👊 Đấm** hiện khi có người trong tầm tay).
- **C** (hoặc nút **Dô! 🍻**) khi đang cầm ly để cụng ly.
- Hàng **🔥❤️😂👏😮🎉** (trên khung chat; điện thoại: cột bên phải) để thả cảm xúc bay lên từ đầu nhân vật.
- Máy tính: **thẻ đang phát** (tên bài, tiến độ, dừng/Mix, bỏ qua, âm lượng, cửa sổ nổi) nằm ngay dưới **Hàng đợi** ở cột phải, bàn DJ nằm dưới nữa khi bạn làm DJ; giữa đáy màn hình để trống cho nhân vật. Điện thoại giữ thanh đang phát ở đáy.
- Khung **Chat** và **Hàng đợi** thu gọn được bằng nút ▾ ở góc (máy tính); trình duyệt nhớ lựa chọn. Chat thu gọn vẫn đếm tin chưa đọc.
- **M** hoặc nút **Mic** để bật/tắt mic.
- Âm lượng chỉnh riêng từng người (cũng áp dụng cho tiếng đấm, còi…).

## Dance Battle

Đến gần sàn LED và nhấn **E** để tham gia cùng tối đa 7 người khác. Nhập chuỗi mũi tên từ trái sang phải rồi nhấn **Space** khi vạch chạy tới đích. Trên điện thoại, chạm các nút tương ứng. Chọn **Rời sàn** để trở lại phòng.

Chuỗi tăng từ 4 đến 8 phím. Giữ combo để nhận thêm điểm. Điểm được tính riêng cho từng bài. Dùng **Bù trễ** nếu tai nghe phát chậm.

Bấm vào dòng **BPM** dưới tên bài hát để chọn nhịp dự phòng cho cả sàn. Có ba mức **Chậm (120 BPM)**, **Vừa nhanh (150 BPM)** và **Cao thủ (180 BPM)**. Mọi người đang nhảy đều có thể đổi mức từ lượt kế tiếp. Sàn vẫn ưu tiên nhịp của AutoMix khi dữ liệu đủ tin cậy.

## AutoMix (chuyển bài mượt)

- Gần hết bài, bài tiếp theo trong hàng đợi vào dần trong lúc bài cũ nhỏ dần (crossfade equal-power), video trên màn hình sân khấu cũng hoà dần sang bài mới. Cả phòng chuyển cùng lúc theo đồng hồ server.
- Độ dài mix chỉnh trong khung **Hàng đợi**: Tắt / 5s / 10s / **15s** (mặc định 10s). Chỉ chủ phòng hoặc DJ chỉnh được.
- Nút **🔀 Mix** (thanh đang phát, bàn DJ, cửa sổ nổi): chủ phòng/DJ bấm để mix sang bài sau ngay, ví dụ đúng lúc hết điệp khúc.
- Khi máy chủ có `yt-dlp` + `ffmpeg`, AutoMix khớp nhịp và cắt khoảng lặng như Apple Music (xem **AutoMix cho link dán vào** bên dưới). Không có thì chỉ crossfade thường, vì trình duyệt không cho đọc âm thanh từ player YouTube/SoundCloud nhúng. Bài ngắn (< 2 lần mix + 15s) hoặc hàng đợi trống thì phát hết rồi chuyển như cũ.
- iPhone/iPad không cho chỉnh âm lượng player nhúng nên ở đó chuyển thẳng (cắt) khi bài mới bắt đầu, trừ khi cả hai bài đều phát từ luồng âm thanh AutoMix.

### AutoMix cho link dán vào

Chỉ cần dán link YouTube/SoundCloud như bình thường. Máy chủ tải âm thanh của bài đang phát và 2 bài kế tiếp bằng `yt-dlp`, rồi phân tích khoảng lặng đầu/cuối, lưới nhịp, BPM và tông. Bài nào xong sẽ hiện nhãn **AutoMix** trong hàng đợi. Với mỗi cặp bài, AutoMix tự chọn cách chuyển:

- **Khớp nhịp**: cả hai bài phát từ luồng âm thanh của máy chủ, nhịp ổn định và chênh không quá 4% BPM. Bài vào được kéo giãn tốc độ (giữ cao độ) cho trùng phách trong lúc chồng nhau. Tông lệch thì đoạn chồng ngắn lại. Chat báo “AutoMix khớp nhịp 123 → 128 BPM”.
- **Cắt khoảng lặng**: bỏ đuôi lặng hoặc đoạn fade dài của bài ra và khoảng lặng đầu bài vào, rồi blend theo độ dài Mix của phòng.
- **Crossfade thường**: khi chưa có dữ liệu phân tích.

Tiếng phát từ máy chủ, còn video YouTube vẫn chạy (tắt tiếng) trên màn hình sân khấu. Bài đầu tiên (phát ngay khi dán) dùng trình phát nhúng như cũ. Nếu luồng âm thanh lỗi, phòng tự quay về trình phát nhúng ở đúng vị trí đang nghe.

**Dữ liệu và bộ nhớ:** tệp âm thanh chỉ được giữ khi bài còn trong hàng đợi hoặc đang phát, sau đó bị xoá. Kết quả phân tích (khoảng 4 KB mỗi bài) được giữ lâu dài trong `data/audio-analysis.json` (đổi chỗ bằng `DATA_DIR`), theo từng link. Dán lại link cũ thì chỉ cần tải lại âm thanh, không phân tích lại. Nếu lần tải đó thất bại, bài vẫn được cắt khoảng lặng và canh thời điểm chuyển nhờ dữ liệu đã lưu.

Yêu cầu: `yt-dlp` (khuyên dùng `pipx install yt-dlp && pipx inject yt-dlp yt-dlp-ejs`) và `ffmpeg` trong `PATH`. Đặt `YTDLP_BIN` nếu `yt-dlp` nằm chỗ khác, hoặc `LINK_AUDIO=off` để tắt. `Dockerfile` đã cài sẵn. Thiếu công cụ thì máy chủ ghi cảnh báo và phòng chạy như cũ. Nhớ cập nhật `yt-dlp` thường xuyên vì YouTube hay đổi cách chặn. Lưu ý: tải âm thanh từ YouTube/SoundCloud vi phạm điều khoản của hai nền tảng này (xem `docs/automix-research.md`).

### Thử nghiệm Beat Mix cho tệp tải lên

Chạy thử trên Linux có `bwrap`, `ffmpeg` và Python 3.12. Cài model vào một môi trường Python riêng rồi chạy app cùng máy chủ.

```bash
uv venv --python 3.12 .venv-beat
uv pip install --python .venv-beat/bin/python torch --index-url https://download.pytorch.org/whl/cpu
uv pip install --python .venv-beat/bin/python beat-this==1.1.0
curl -fL https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt -o .venv-beat/final0.ckpt
BEAT_MIX_PYTHON="$PWD/.venv-beat/bin/python" BEAT_MIX_MODEL="$PWD/.venv-beat/final0.ckpt" npm run dev
```

Trong **Hàng đợi**, chọn **Tải tệp âm thanh** và thêm hai tệp bạn có quyền chia sẻ và phối. Hỗ trợ MP3, WAV, FLAC và Ogg, tối đa 20 MB và 10 phút mỗi tệp. AutoMix thử khớp nhịp khi cả hai bản có lưới nhịp ổn định. Nếu không tìm được cặp nhịp phù hợp, app dùng crossfade hiện tại. Tệp chỉ phục vụ qua đường dẫn ngẫu nhiên khi còn nằm trong phiên phát hoặc hàng đợi. Bản thử nghiệm dùng cùng origin với máy chủ API (hoặc proxy Vite khi chạy local) và chưa được bật trong Docker/Vercel hiện tại.

## Cửa sổ nổi

- Nút **⧉** ở góc thẻ đang phát mở một cửa sổ nhỏ **luôn nằm trên mọi app** (Picture-in-Picture), như PiP của YouTube: video (hoặc ảnh bìa SoundCloud), tên bài, tiến độ, vote bỏ qua / dừng / chuyển / Mix (chủ phòng, DJ), âm lượng. Kéo, đổi kích thước bằng tay; đóng bằng nút của trình duyệt hoặc bấm ⧉ lần nữa.
- Chỉ có trên **Chrome / Edge máy tính** (Document Picture-in-Picture API); trình duyệt khác và điện thoại không hiện nút.
- Tiếng vẫn phát từ tab Lounge (cứ để tab mở); video trong cửa sổ nổi là bản tắt tiếng chạy theo cùng đồng hồ.

## Mic, karaoke

- Bật mic để nói chuyện: **ở gần nghe to, ở xa nghe nhỏ**, có định hướng trái/phải theo vị trí nhân vật (WebRTC P2P, âm thanh không đi qua server).
- Lên **sân khấu** với mic bật là thành ca sĩ: cả phòng nghe rõ như nhau, có thêm chút vang. Người hát nên **đeo tai nghe**, nếu không mic sẽ thu lại tiếng nhạc từ loa.
- Người đang nói có viền xanh quanh tên, 🎤 cạnh tên là đang bật mic.
- Mic chỉ chạy trên **HTTPS hoặc localhost** (link tunnel `https://…trycloudflare.com` là được).
- Mạng chặt (4G, mạng công ty) có thể không nối P2P được: đặt TURN server qua biến môi trường `TURN_URLS` (cách nhau dấu phẩy), `TURN_USERNAME`, `TURN_CREDENTIAL`.
- Kiểu mesh: mỗi cặp nối thẳng với nhau, ổn với khoảng **8–10 người bật mic** cùng lúc. Giọng nói đến ngay (~0.1–0.3s) còn nhạc thì mỗi máy tự phát và được đồng bộ, nên hát theo có thể lệch nhạc một chút giữa các máy.

## Đấm nhau

- Đấm chỉ **đẩy văng** người kia, không mất máu.
- Không đánh được người đang ngồi, đang làm DJ, hay đứng khác tầng (sân khấu/sàn).

## DJ

- Một người làm DJ một lúc. DJ có quyền nhạc như chủ phòng: chuyển bài, dừng/phát, đưa bài lên đầu hàng đợi (⬆), xoá bài.
- Bàn DJ có hiệu ứng cho cả phòng: 📯 còi hơi, ⚡ nháy đèn strobe, 🎉 pháo giấy, 🌫️ khói, 🌈 đổi màu đèn.

## Quầy bar "1, 2, 3, dô!"

- Ở quầy bar bấm **E** → chọn **1** Bia, **2** Trà sữa, **3** Cà phê muối, **4** Nước ngọt (hoặc "Bỏ ly xuống"). Nhân vật cầm ly trên tay, ai cũng thấy.
- Cầm ly bấm **C**: đếm "1… 2… 3…" trên đầu nhóm, ai cầm ly đứng trong ~4,5m bấm **C** là vào cùng nhóm. Tới **DÔ!** cả nhóm quay vào giữa, nâng ly, "keng" và bọt bắn lên; chat báo "A và B cụng ly! Dô!".
- Bị đấm trúng thì rớt ly (nước văng xuống sàn).

## Thả cảm xúc

- Bấm 🔥❤️😂👏😮🎉: emoji bay lên từ đầu nhân vật của bạn, cả phòng thấy. Cả phòng thả nhiều (≥ 8 cái trong 3 giây) thì thành **mưa cảm xúc** khắp màn hình.

## Khoá phòng

- Bấm **số người online** → mục "Ai được vào phòng" (chỉ chủ phòng đổi được):
  - **🔓 Mở**: ai có link cũng vào.
  - **🔒 Mật khẩu**: người mới phải nhập mật khẩu ở màn hình vào phòng.
  - **🚪 Duyệt**: người mới bấm "Vào phòng" thì chủ phòng thấy thẻ "X muốn vào phòng" với nút **Cho vào / Từ chối**. Chuyển về Mở thì mọi người đang chờ được vào luôn.
- Người đang trong phòng mà rớt mạng thì tự vào lại trong 10 phút không cần mật khẩu. Người bị vote kick thì mất quyền đó.
- Biểu tượng 🔒 / 🚪 hiện cạnh mã phòng khi phòng đang khoá.

## Hàng đợi

- **Tìm bài như máy karaoke:** gõ tên bài / ca sĩ vào ô ở khung Hàng đợi rồi Enter (nút **Tìm**). Kết quả YouTube hiện ngay trong khung; bấm vào bài (hoặc **+**) để thêm, chọn liền nhiều bài được. **✕** hoặc **Esc** để quay về hàng đợi.
- Dán link YouTube / SoundCloud vào cùng ô đó thì nút thành **Thêm** và bài vào thẳng hàng đợi như cũ (SoundCloud chỉ thêm bằng link).
- Dán **link playlist YouTube** (`youtube.com/playlist?list=…`) để thêm một lần tối đa **15 bài** đầu, theo đúng thứ tự (bỏ bài riêng tư/đã xoá). Link bài hát có kèm `&list=` vẫn chỉ thêm một bài; mix tự động (`list=RD…`) không hỗ trợ.
- Bài từ một playlist được gom dưới dòng **📃 tên playlist** trong hàng đợi, có nút **Bỏ cả playlist**: ai cũng bấm được (chat báo ai bỏ playlist của ai). Nếu bài đang phát cũng thuộc playlist đó và bạn là người thêm, chủ phòng hoặc DJ thì chuyển luôn sang bài khác.
- Dán **link livestream YouTube** (`youtube.com/live/…`, hoặc tìm tên: kết quả đang phát trực tiếp có nhãn **🔴 Trực tiếp**) để cả phòng xem trực tiếp cùng nhau. Mọi người xem ở điểm trực tiếp mới nhất nên có thể lệch nhau vài giây; không tạm dừng hay tua được, không AutoMix. Live phát đến khi được bỏ qua, hoặc tự chuyển bài khi buổi phát kết thúc (server kiểm tra mỗi phút). Buổi live chưa bắt đầu sẽ bị từ chối.
- Mỗi người tối đa **15 bài** đang chờ trong hàng đợi, cả phòng tối đa **100 bài** (10 người cùng dán playlist cũng không quá 100).
- Tìm kiếm dùng API nội bộ của YouTube qua thư viện `youtubei.js`: không cần API key, không giới hạn lượt, server nhớ kết quả 30 phút. Vì không chính thức nên có thể hỏng khi YouTube đổi; lúc đó cập nhật `youtubei.js` (`npm i youtubei.js@latest`), dán link vẫn chạy bình thường.
- **Ai cũng bỏ được bài chưa phát** (nút ✕); nếu bỏ bài của người khác thì chat báo ai đã bỏ bài nào.

## Vote kick

- Bấm vào **số người online** ở góc trên trái để xem danh sách, bấm **Vote kick** cạnh tên người muốn đá.
- Cần **hơn một nửa số người còn lại** (không tính người bị vote) đồng ý trong **30 giây**. Mỗi lúc một vote; người bị vote không được bỏ phiếu.
- Chỉ đá ra khỏi phòng, không cấm: người đó có thể vào lại bằng link.

## Test

Khi đổi nội thất, ánh sáng tĩnh hoặc vị trí tương tác trong phòng 3D, chạy `npm run bake:scene` khi máy chủ Vite đang chạy. Lệnh dùng Chromium của Playwright (hoặc `CHROME_BIN`) và cập nhật asset `src/client/world/lounge.scene.bin`.

```bash
npm test             # unit (vitest): parser link, phòng, vote, host, timer chuyển bài
npm run test:e2e     # Playwright 2–3 trình duyệt cùng phòng (YouTube được giả lập)
# Nếu đã có Chromium sẵn: CHROME_BIN=/path/to/chrome npm run test:e2e
```

YouTube chặn phát trong trình duyệt tự động (lỗi 150), nên e2e thay YouTube IFrame API bằng `tests/e2e/fake-youtube.js` để kiểm logic đồng bộ. Phát YouTube thật cần thử trên trình duyệt thường.

## Cấu trúc

```
src/shared   protocol.ts (sự kiện socket, giới hạn), media.ts (parse link)
src/server   index.ts (express + socket.io + proxy ảnh), Room.ts, RoomManager.ts, oembed.ts, rateLimit.ts
src/client   App.ts, net/ (socket, ClockSync), media/ (YouTube/SoundCloud adapter, SyncEngine),
             game/LoungeGame.ts, world/ (Lounge, StageScreen, colliders), entities/ (Avatar), ui/
```
