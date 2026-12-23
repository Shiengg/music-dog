# Changelog

Everything that has shipped in **Lounge**, newest first, for anyone joining the project.
Each entry says what changed, why, and where the code lives. User-facing behaviour is described in
`README.md` (Vietnamese); project rules for contributors are in `CLAUDE.md`.

Format follows [Keep a Changelog](https://keepachangelog.com). The production site uses Vercel
for the frontend and a Docker-hosted backend behind Tailscale Funnel.

## [Unreleased]

## [1.16.3] - 2026-12-24

### Playback

- A song no longer restarts every eight seconds, or gets cut short, because the room was told the previous song's length. YouTube's player keeps answering for the old video for up to a second after the next one is cued, and the server keeps the first length it hears (`YouTubeAdapter`).
- Small timing differences on YouTube are now closed by playing at 0.95x or 1.05x for a few seconds. The player supports those speeds but does not list them, so the correction from 1.14.0 never ran: listeners stayed up to 0.45 s off the beat or heard a seek (`YouTubeAdapter.setRate`).
- If the room still expects a longer song than the player has, listeners wait quietly at the end for the next track instead of looping the start (`SyncEngine`).
- SoundCloud progress from the previous song is ignored while the next one loads, so its length and position no longer leak into the new song (`SoundCloudAdapter`).
- AutoMix for links stays on when `yt-dlp` or `ffmpeg` is slow to start. A check that timed out on a busy disk after a reboot used to turn it off until the next restart (`LinkAudio`).

## [1.16.2] - 2026-12-17

### Texas Hold’em

- Opening the table reserves its final size while artwork loads. Minimizing and expanding now resize the table immediately and keep betting controls in place.
- The picture-in-picture table uses the full window without reserving space for room chat.
- The app now ships Be Vietnam Pro with the game so the room and floating table use the same font.

## [1.16.1] - 2026-12-17

### Texas Hold’em

- The compact table now opens in the centre of the room and uses the lounge’s typography and colours.
- Both table sizes use the existing room chat. Drafts survive resizing, and Escape leaves the chat field before closing the table. The table log now shows only hand history.
- On phones, chat sits below the compact table so betting controls remain accessible. The expanded table leaves space for chat alongside it.

## [1.16.0] - 2026-12-16

### Dance Battle

- The boxing ring has been replaced with an LED dance floor for up to eight players. Press **E** near the floor, enter the arrows in order and hit **Space** in the gold zone. Touch controls and audio delay adjustment are available in the dance panel.
- Everyone plays the same sequence to the room's music. The server tracks timing grades, combos and scores for each song. Sequences grow from four to eight arrows (`DanceBattle`, `DancePanel`).
- Dance Battle uses AutoMix beat data when reliable. Tap the BPM under the song title to choose **Chậm** (120), **Vừa nhanh** (150) or **Cao thủ** (180) for fallback rounds. Changes take effect on the next eligible round without interrupting a combo.
- Avatar poses blend between moves. All 144 LED tiles share one draw call, and score updates reuse the existing leaderboard rows (`Avatar`, `DanceFloor`).

### Texas Hold’em

- The redesigned 3D table has a smaller bottom-left panel that players can expand. Portrait phones keep the compact centred layout. **Rời ghế** closes the poker view immediately.
- The illustrated table loads on demand. If it fails to load, players can still use the compact controls (`CardTablePanel`, `PokerTable`).
- A disconnect now leaves the table, the same as **Rời ghế**. This replaces the 90-second seat and hand reservation from 1.14.0 and 1.15.0, which could leave a ghost seat nobody could take. Mid-hand, a poker hand folds; other games auto-play the seat until the hand ends. When a tab reconnects before its old socket has timed out, the server drops the old connection at once, so the seat frees immediately (`Room.admit`, `CardTable.depart`).
- A seat whose player left mid-hand shows **Đã rời** until the hand ends, and turn labels fall back to the seat number.

### Room interface

- The landing page defers loading the 3D room. Room controls adapt to smaller screens, and players can swipe down on a panel header to dismiss it without interrupting list scrolling.
- Chat preserves the reading position when new messages arrive. The queue reuses unchanged track rows to reduce work during updates (`ChatPanel`, `QueuePanel`).

## [1.15.0] - 2026-12-16

### Texas Hold’em

- Tan’s [PR #7](https://github.com/Shiengg/music-dog/pull/7) adds an illustrated table, chip stacks, a bet slider, dealer updates, room chat and quick emoji.
- On supported desktop browsers, open the table in an always-on-top window. The regular table stays centered, with a compact layout on portrait phones.
- The new table keeps half-pot and pot presets, one-turn auto-check and capped auto-call. Temporary disconnects preserve the seat and hand for 90 seconds. Choosing to leave still releases the seat.
- Updated engine.io-client to 6.6.9 to remove an outdated nested WebSocket dependency.

## [1.14.0] - 2026-12-16

### Playback

- AutoMix prepares up to four queued links and gives browsers four seconds to load the next track. The outgoing deck holds its volume while the next player buffers at the start of a fade.
- Small timing differences are corrected with playback speed where supported. The player waits for persistent drift before seeking and spaces automatic seeks at least eight seconds apart on a track.
- If a prepared stream fails or stalls for eight seconds, the affected listener switches to the original embedded player at the current room position. Older clients can still trigger a shared fallback by majority.
- Minute summaries in the backend logs track buffering, clock drift, playback corrections, reconnects, network latency and server load. The summaries use random session and room identifiers.

### Card tables

- The larger, centered dialog gives seats, wagers and community cards separate space. Poker players can queue a single check or a call up to a chosen amount.
- Rejoining the same room in the same browser restores the reserved seat and hand within 90 seconds. Turn timers keep running. Vacated seats clear the previous player's name.

## [1.13.0] - 2026-12-16

### Changed

- In 8-ball, tap a ball to aim at its center or drag for a cut shot. Use the curved arrows to fine-tune the angle, set a steady power level, then press **Đánh** or Space. The overhead view shows the stripes and extends the target ball's guide to the next obstacle.
- Boxing prompts now check facing and reach. The punch button fades during recovery.

### Added

- Tiến Lên can suggest a legal play using your selected cards. Use **Bỏ chọn** to clear the selection.
- Hold’em offers half-pot and pot-sized raises when legal. Xì Dách explains when you can stand.

## [1.12.0] - 2026-12-12

### Changed

- Busy rooms run much better on slower CPUs. Each avatar's body is now one mesh per joint instead of one per shape, and a per-vertex part slot keeps every part's colour and shine, so avatars look the same while costing about 9 draw calls instead of 24 (6 shadow casters instead of 23). Face and neck accessories no longer cast shadows; theirs fell inside the body's own shadow. With 16 people on the medium preset a frame takes about 361 draw calls instead of 591. With the CPU throttled 4x, render time per frame dropped from 11.9 to 7.4 ms, and at 6x the room holds 60 FPS instead of 49 (`src/client/entities/Avatar.ts`).
- Name labels no longer recompute every object's world position a second time each frame (`src/client/game/LoungeGame.ts`).
- The stage screen paints its idle and SoundCloud backgrounds (blurred cover, titles) once instead of 8 times a second. A redraw with cover art went from about 10.6 ms to 3 ms, and the picture is pixel-identical (`src/client/world/StageScreen.ts`).

### Added

- On a slow device the medium preset first softens the resolution to 0.85x, then 0.75x, and keeps its lighting, shadows and effects. If frames are still slow there for about 8 seconds and you never picked a preset, the room switches to "Thấp" and says so. If you did pick one, it suggests a lighter preset once per visit (`src/client/game/AdaptiveResolution.ts`, `src/client/App.ts`).

### Fixed

- A 90 FPS limit on a 60 Hz screen no longer lowers the resolution. The frame budget now accounts for the display's refresh rate (`src/core/Loop.ts`).

## [1.11.0] - 2026-12-12

### Changed

- AutoMix beat matches are now DJ-style blends. The overlap is a whole phrase (16 or 8 bars, up to 36 s) and ends where the outgoing song's music ends. The new song comes in with its bass cut, the two basslines swap on the middle downbeat, and then the old song fades out. Afterwards the new song glides back to its own tempo over 8 bars instead of jumping (`src/server/beatMix.ts`, `src/client/media/SyncEngine.ts`, `src/shared/playbackTime.ts`).
- Beat matching accepts tempo differences up to 8%, up from 4%, with pitch preserved.

### Fixed

- AutoMix no longer runs a long blend on a beat grid that is half a beat out. The analysis now scores each bar's grid, and blends fall back to a short transition where the grid looks off-beat. Tracks analyzed by earlier versions are re-analyzed the next time they are queued.

## [1.10.1] - 2026-12-12

### Fixed

- AutoMix no longer overlaps two songs for 10 seconds when their beats can't be matched, and no longer fades a song out mid-chorus. The analysis now stores a loudness curve. If the outgoing song fades out on its own, the next song comes in over that fade. If it ends loud, there is a 2-second quick blend right where its music stops. On 10 reference songs the outgoing track is now 11–21 dB quieter when the next one enters, instead of 0–5 dB (`src/server/beatMix.ts`, `src/server/audio/analyze.ts`).
- Key detection uses spectral-peak chroma with KeyFinder profiles: 9 of 9 reference songs get a mix-compatible key, up from 3. Tracks analyzed by 1.10.0 are re-analyzed the next time they are queued.
- During a beat match each browser keeps both decks within about 15 ms using small pitch-preserving speed changes instead of jumps, and the outgoing deck is corrected too (it used to drift by 60–120 ms) (`src/client/media/SyncEngine.ts`).

### Changed

- Playwright runs Chromium on the GPU. Software WebGL made the 3D room take about 3.5 s per frame, so the WebGL e2e tests timed out.

## [1.10.0] - 2026-12-12

### Added

- AutoMix for pasted links, in the style of Apple Music AutoMix. While a YouTube or SoundCloud link waits in the queue, the server downloads its audio with yt-dlp and analyzes it: edge silence, a beat grid with downbeats, BPM and key. It does this for the playing track and the next two. For each pair of tracks it then picks a **beat match** (time-stretched to aligned downbeats, ≤4% tempo change, shorter overlap when keys clash), a **silence trim** blend, or the plain crossfade. Chat announces beat matches, and prepared tracks show an "AutoMix" chip in the queue (`src/server/LinkAudio.ts`, `src/server/audio/analyze.ts`, `src/server/beatMix.ts`, `src/server/Room.ts`).
- Prepared tracks play from a same-origin server stream through the Web Audio deck, while the YouTube video keeps playing muted on the stage screen. If the stream fails, the room drops back to the embed at the same position (`src/client/media/SyncEngine.ts`, `src/client/media/UploadAdapter.ts`).
- Audio files exist only while a track is queued or playing. Analysis (~4 KB per track) is kept per link in `data/audio-analysis.json` (`DATA_DIR`). A repeated link skips the analysis, and if its download fails it still trims silence from the cached analysis.
- An experimental beat-mix path for uploaded audio files, off unless `BEAT_MIX_PYTHON` and `BEAT_MIX_MODEL` are set (`src/server/AudioUploads.ts`).

### Changed

- Graphics default to the medium preset, and the avatar preview frees its GPU context once you join (`src/client/ui/JoinGate.ts`, `src/client/game/LoungeGame.ts`).
- The Docker image installs ffmpeg and yt-dlp. Set `LINK_AUDIO=off` to disable link AutoMix; the Playwright web server does, because the e2e tests drive a fake YouTube player.

## [1.9.4] - 2026-12-12

### Changed

- The room skips redrawing shadows while nothing moves, which saves about 9% more GPU per idle frame (`src/client/game/LoungeGame.ts`).
- The avatar preview on the join screen draws at 30 FPS instead of the display's full refresh rate (`src/client/ui/JoinGate.ts`).
- The coffee tables share one simpler material, so the room needs fewer draw calls (`src/client/world/Lounge.ts`).

## [1.9.3] - 2026-12-12

### Changed

- The room uses much less GPU, so fanless laptops such as the MacBook Air stay cool. The stage and ring lights are now soft glow patches that still follow the track colour, and the "Cao" (high) preset renders at 1.25x instead of 1.5x. GPU time per frame dropped by about 44% (`src/client/world/Lounge.ts`, `src/client/game/LoungeGame.ts`).
- The room redraws at 30 FPS when nothing has moved for 2 seconds and at 20 FPS while the browser window is not focused. Any movement, input, DJ effect or pool shot brings full speed back at once.
- The highest FPS limit is now 90 instead of 120. A saved 120 becomes 90.

## [1.9.2] - 2026-12-12

### Changed

- The 3D card table now matches the card panel. It has green baize with a brass betting line, a padded rail, the same card faces and backs, and a brass dealer puck.
- Chip stacks show live bets and the pot on the table. A ring on the felt marks the current turn and turns pink on your own turn.

## [1.9.1] - 2026-12-12

### Changed

- The card table panel now shows a small felt table with your seat at the bottom, bets and shown hands in front of each player, and results on the seats.
- Your hand is a fan of full-size cards that fits all 13 Tiến Lên cards on a phone. Pink highlights appear only on your own turn, and the raise button shows the amount it commits.

## [1.9.0] - 2026-12-12

### Added

- A shared card table opposite the bar for no-limit Texas Hold’em (2–10), Tiến Lên Miền Nam (2–4), and Xì Dách (2–7 including the dealer).
- Adaptive seating, spectator views, private hands, round results, and seat recovery after a brief disconnect.

### Changed

- Two sofa bays and one floor lamp moved along the west wall to make room for the table and its walking paths.

## [1.8.0] - 2026-12-12

### Added

- Two private TVs beside the stage, each with its own queue, playback controls, and cinema view.
- Linh greets seated bar guests, reacts to drink orders, and joins a toast when a player is seated alone at the bar.

### Changed

- The lower-right corner keeps its sofa as regular seating. The test TV and coffee table were removed.
- The bar now has a continuous counter, illuminated shelves, and a sign above the backbar.

## [1.7.2] - 2026-12-11

### Changed

- The cue-ball contact selector uses a movable dot without a coordinate readout.

## [1.7.1] - 2026-12-11

### Fixed

- The pool power meter shows full strength at the top and minimum strength at the bottom.

## [1.7.0] - 2026-12-11

### Added

- Start team pool with an even roster. Players split into two equal sides, share a ball group, and rotate shooters.
- Player name tags and the pool scoreboard show solids or stripes once the groups are assigned.
- Choose the cue-tip contact point and elevation. The 3D guide shows the strike point and jump arc. Center, high, low, and side contact affect the cue ball, including draw shots that roll backward after contact.

### Changed

- The pool power indicator sweeps from soft to strong and back. Clicking the cloth, pressing Space, or using Shoot applies the displayed strength.
- Aim with the pointer and click or tap the cloth to place the cue ball after a foul. The angle and placement sliders have been removed.

## [1.6.0] - 2026-12-11

### Changed

- Play pool directly in the 3D lounge with the camera framed at the end of the table. Point or tap on the cloth to aim with the cue and object-ball guide.
- Drag the vertical power bar down to pull the cue back and increase force. Move it up for a softer shot, then press Space or tap Shoot.
- The 3D table interpolates ball positions between server updates and targets at least 60 FPS during play.

## [1.5.3] - 2026-12-11

### Fixed

- Cancel the pool simulation when a solo player leaves during a shot.

## [1.5.2] - 2026-12-11

### Changed

- The overhead pool guide marks where the cue ball will make contact and shows the object ball’s direction after impact.
- The overhead table interpolates ball positions between server updates and pauses 3D drawing behind the open table.

## [1.5.1] - 2026-12-11

### Added

- Press Space to shoot on your turn at the pool table. Space still jumps in the lounge.

## [1.5.0] - 2026-12-11

### Added

- A playable 8-ball pool table opposite the boxing ring. Walk up and press E to play a two-player match, practice solo, or watch a match.
- Aim from above with touch, a mouse, or keyboard sliders. The server synchronizes ball motion, turns, solids and stripes, fouls, and ball-in-hand placement for both players.

## [1.4.1] - 2026-12-11

### Changed

- The sofa TV opens in Cinema Mode with a screen-filling view and a floating menu for the watch party queue and controls.

## [1.4.0] - 2026-12-11

### Added

- Sit on the sofa beside the TV to join a synchronized watch party with its own queue and host controls. Standing up returns you to the main stage.
- The inactive screen shows the current thumbnail without loading another video player.

## [1.3.1] - 2026-12-11

### Changed

- Skip remote avatar pose updates outside the camera view while keeping their positions, room interactions, and spatial voice current.
- Use lighter meshes for distant avatars on Low and Medium. Medium refreshes the shadow map up to 30 times per second.
- Decode the prepared lounge in a background worker. Mesh bounds are computed when baking the scene, and Vercel lets browsers reuse the versioned scene without revalidating it on every visit.

## [1.3.0] - 2026-12-11

### Added
- **YouTube livestreams.** A live link (`youtube.com/live/…` or a watch link of a stream that is on
  air) queues like a song, marked **TRỰC TIẾP**; search shows live results too ("🔴 Trực tiếp").
  Streams that have not started yet are refused.
  - Everyone watches at the live edge instead of the shared clock, so viewers can be a few seconds
    apart (YouTube sets each one's latency). The player loads without a start position. A stuck
    stream is reloaded, which also lands it back on the edge: 4 s after it fell out of playing
    into an error or "unstarted" (YouTube raises error 5 mid-stream now and then and stops there;
    in testing it came back in ~4 s), 25 s of plain buffering, waiting longer after repeated
    failures. The "tap to play" prompt only shows before the stream has ever played.
    `getDuration()` is not used for any of this: for a stream it updates in jumps and was about an
    hour off in testing.
  - A stream cannot be paused or seeked and never crossfades (AutoMix plays the track before it
    out, then cuts). It plays until skipped (host, DJ, vote) or until it goes off air: the server
    asks YouTube every 60 s (`LIVE_CHECK_MS`) and moves on after two "not live" answers in a row,
    so the client's `ended` event is still never trusted. A reported "duration" is ignored.
  - The now-playing card and the floating player show a red pulsing "🔴 TRỰC TIẾP" bar instead of
    times; the pause button is hidden.
  - `QueueItem.live`, `SearchHit.live`; `probeLive` (`youtubei.js` `getBasicInfo`) in
    `src/server/search.ts`, called from `resolveMedia` and from the room through
    `RoomHooks.isLive`; `tickLive` in `SyncEngine.ts`. Tests in `tests/unit/live.test.ts`.

### Changed
- **Jump.** **Space** now plays a real jump instead of the 1.0.1 "Nhảy cẫng" emote (which stays
  in the F7 wheel); the 1.0.1 key guards are kept (chat, buttons, modifier keys). Like a movement
  key: walking carries on underneath, a dance stops. A short crouch, a 1.4 m hop with the legs tucked, and a squash on landing with a soft thump; the
  blob shadow stays on the floor and shrinks. Everyone sees it (`jump` event, 550 ms server
  cooldown, not while seated or knocked out); a remote jump is delayed by the interpolation delay
  so it lines up with that avatar's walk. Phones get a **Nhảy lên ⤒** button (hidden with a
  mouse). `Avatar.playJump` / `applyJump`, `Room.jump`, `sfx.land`.

---

## [1.2.0] - 2026-12-11

### Added

- The 3D lounge has a separate 30, 60, or 120 FPS limit. The browser remembers it independently of graphics quality.
- Press **Esc** to open or close graphics settings. Chat, the emote wheel, and Cinema Mode keep their existing Escape controls.

### Fixed

- The render loop respects the selected cap on high-refresh displays, including 120 FPS on a 144 Hz display.

## [1.1.0] - 2026-12-11

### Added

- The graphics settings menu offers Low, Medium, High, and Minimal Mode. Preferences are saved in each browser.
- Low 3D uses a smaller render surface, baked floor contact shading, and simpler effects and distant accessories.

### Changed

- The browser loads a shared, prebuilt lounge scene with merged geometry and compressed textures.

## [1.0.1] - 2026-12-11

### Added

- Press **Space** to jump in the 3D lounge while standing or moving. Each press triggers one jump, visible to other people in the room. Space still types normally in chat.

### Fixed

- Remote avatars move more smoothly when position updates arrive with network delay or jitter. The game adjusts buffering separately for each player.

## [1.0.0] - 2026-12-11

The first stable Music Dog release brings synced listening, a multiplayer 3D lounge, and a
lightweight turntable into the same shareable room.

### Listening together

- Search YouTube by song or artist, paste YouTube or SoundCloud track links, or import up to
  15 playable tracks from a YouTube playlist. Remove a playlist's queued tracks together.
- Listen in sync across browsers, including when joining mid-track. The room advances tracks
  automatically and supports skip votes, per-listener volume, and a shared queue.
- Hosts and DJs can pause, resume, seek, skip, reorder tracks, and trigger AutoMix. The queue
  supports Off, 5, 10, or 15-second crossfades.
- Keep playback controls in an always-on-top player on supported desktop browsers.

### Three ways to experience the room

- **3D Lounge** includes a stage, video screen, DJ booth, cinema seats, bar, and boxing ring.
  Customize avatars, explore with keyboard or touch, and use shared emotes and reactions.
- **Cinema Mode** frames the stage video and folds the room controls into a floating menu.
  It lowers the 3D frame rate and skips shadow updates once the camera settles.
- **Minimal Mode** (`Gọn nhẹ`) skips WebGL when enabled at startup and remembers the choice
  in the browser. Switch views mid-track while keeping playback and the room connection.
  YouTube shows the video above an integrated vinyl deck. SoundCloud gets a full-size
  turntable. The track artwork spins with playback and respects reduced-motion settings.

### Rooms and multiplayer

- Create and share invite links, automatically reconnect, and hand off host privileges when
  the host leaves. Choose open, password, or approval-based admission and use vote kick.
- Chat in a panel and through avatar bubbles. Talk over spatial WebRTC voice or sing from
  the stage in karaoke mode. Order drinks, toast nearby friends, box, or run DJ effects.
- Use a responsive Vietnamese interface with collapsible chat and queue panels.

### Performance and deployment

- Remote avatars move more smoothly through timestamped interpolation. Fixed excessive
  avatar height when rapidly switching between sitting and standing.
- Lower GPU load with frame-rate caps, adaptive render resolution, and fewer dynamic lights.
- Serve the web app on [music-dog.vercel.app](https://music-dog.vercel.app/) with a Docker
  backend behind Tailscale Funnel. Use direct WebSockets with HTTP polling as a fallback.
- Run the server as a non-root container user, with per-connection rate limits and caps of
  128 real-time connections, 64 rooms, and 16 members per room.

Room state is held in memory. A backend restart clears existing rooms. YouTube search and
playlist import depend on YouTube availability.

---

## 2026-12-10: Avatar movement (PR #2)

### Fixed
- **Avatars flew into the sky when E (sit / stand) was spammed.** Re-targeting a hop mid-air restarted it
  from the current height *including* the arc, and the arc grows with the height difference, so each press
  started higher than the last (40 presses 120 ms apart reached ~450 m). The hop now restarts from the base
  path between real levels and only fades out the arc still in the air: the peak stays at one normal hop
  (0.5–1.1 m) whatever the press rate. Affected everyone's view of the spammer, not just their own.
  - `src/client/entities/HopArc.ts` (new), used by `Avatar.animate()`; tests in `tests/unit/hopArc.test.ts`.

### Changed
- **Other people's avatars now walk at an even pace.** Remote avatars used to chase the latest 10 Hz
  position with exponential smoothing, so a steady 6 u/s walk surged between 4 and 8.6 u/s on screen (±31%).
  Now each move carries a timestamp and receivers replay it 200 ms in the past, interpolating linearly
  between samples: ±4–6% on a normal connection.
  - Client stamps `move` with `t` = its estimate of server time (`ClockSync`).
  - Server stores it (clamped to the last second, never in the future) and forwards `positions` at
    **20 Hz** (`LIMITS.broadcastHz`) with a per-entry `t` and the broadcast time `at`. Clients still send at
    10 Hz (`LIMITS.positionHz`), so bandwidth is unchanged; samples just wait ≤ 50 ms on the server.
  - Receivers map server time to `performance.now()` using the fastest delivery seen (jitter-proof).
  - Trade-off: others are drawn ~0.2 s behind real time (the old smoothing lagged ~0.1 s). Your own avatar
    is unaffected.
  - Backward compatible: `t` and `at` are optional, so old tabs keep working against the new server.
  - `src/client/entities/PositionBuffer.ts` (new), `AvatarManager.ts`, `App.ts`, `src/server/Room.ts`,
    `RoomManager.ts`, `index.ts`, `src/shared/protocol.ts`; tests in `tests/unit/positionBuffer.test.ts`
    and `room.test.ts`.

## 2026-12-11: Cinema row and YouTube playlists (PR #3)

### Added
- **Cinema row.** Four red recliners in the middle back of the lounge, facing the stage, with a
  "cinema" neon panel on their back. E on a seat ("Xem phim") enters **cinema mode**: the camera
  glides (0.9 s) until the stage screen fills the window edge to edge (16:9 inside the window),
  and the rest of the room fades to black around a hairline border. Rendering then drops to
  **15 fps** and the shadow pass is skipped. The screen is a DOM iframe, so the video itself still
  plays at full rate. E, Esc or walking stands up. Dragging, zoom and click-to-walk are off while
  seated. Others just see you sitting.
- **Cinema HUD.** While seated, the whole HUD (room bar, queue, now playing, chat, reactions) folds
  into one faint floating ☰ button in the top-right corner, which fades further when the mouse is
  still. It opens the panels as see-through overlays on the video (no backdrop blur, so the video is
  not re-blurred every frame); clicking the picture or Esc hides them again, and Esc with them
  hidden stands up. A dot on the button marks new chat messages. Enter (or tabbing into the HUD)
  opens the panels, so chatting works as usual.
  - The dark surround is `.cine-mask`, a hole the size of the projected screen with a huge box
    shadow, placed each frame by `LoungeGame.cinemaFraming`.
  - `src/client/world/Lounge.ts` (`CINEMA`, `buildCinemaRow`), `Seat.cinema` in `AvatarManager.ts`,
    cinema code in `LoungeGame.ts` (`updateCinema`, `cinemaFraming`), `setCinema`/`wireCinema` in
    `App.ts`, `#cinema-fab` in `index.html`, `body.cinema` / `body.cinema-ui` styles.
- **YouTube playlists.** Pasting `youtube.com/playlist?list=…` adds the first **15** playable tracks
  (`LIMITS.playlistMax`) in one go, with one chat line and a toast that says why it stopped short
  (playlist cap, your limit, or a full queue). A watch link with `&list=` still adds one song; mixes
  (`RD…`) are refused. Read with `youtubei.js` `getPlaylist` (current `LockupView` items and older
  `PlaylistVideo`), cached 30 min.
  - Tracks from one paste share `QueueItem.batch` (`{ id, title }`). The queue shows a
    "📃 title · N bài" header with **Bỏ cả playlist** (`queue:removeBatch` → `Room.removeBatch`):
    anyone may drop the waiting tracks, as with single tracks, and the chat says who dropped whose.
    The playing track is skipped too if it is from that playlist and the person could skip it anyway
    (adder, host, DJ).
  - `parsePlaylistUrl` in `src/shared/media.ts`, `fetchPlaylist` / `toPlaylistTracks` in
    `src/server/search.ts`, `Room.addMany`, `queue:add` ack now carries `PlaylistAdded`. Tests in
    `tests/unit/playlist.test.ts`.

### Changed
- Per-person queue limit 10 → **15** (`LIMITS.queuePerUser`), so one playlist fits. The room cap
  stays 100, so ten people pasting playlists at once still stop at 100.
- `youtubei.js` log level set to errors only (its parser warned on every search result).

---

## 2026-12-10: Performance (PR #1, `7d0abaa`)

Laptops ran hot and lagged. Profiling (Chromium on an M2, 8 avatars, 1440×900 @2x) showed the GPU was the
bottleneck: CPU work per frame was < 1 ms, while skipping the WebGL render alone made frames 13× faster.
Every lit pixel evaluated 13 lights plus the environment map at DPR 2 with MSAA, redrawn on every display
refresh.

### Changed
- **Frame-rate cap**: 60 fps in the room, 30 fps while the room is only a backdrop behind the landing /
  join screens. 120/144 Hz displays used to render 2–2.4× more often. `src/core/Loop.ts`.
- **Adaptive resolution**: max pixel ratio 1.5 (was 2). It steps down to 1.25 and then 1 after ~4 s of late
  frames, and climbs back after the frames have been on time for a while. `src/client/game/AdaptiveResolution.ts`.
- **Floor lamps**: 5 `PointLight`s replaced by additive light pools on the floor and wall, matched to the
  old look by pixel sampling (within ~±10/255). Lights went from 13 to 8; the stage spots, pink wash and
  ring light are kept. `src/client/world/Lounge.ts` (`LAMP_POOL`), `textures.ts` (`lightPoolTexture`).
- `?debug` diagnostics now include `fps` and `pixelRatio`.

### Result
Frame cost 16–17 ms → **8 ms** (GPU ~100% → ~50% busy at 60 fps). Tests: `tests/unit/loop.test.ts`,
`tests/unit/adaptiveResolution.test.ts`.

---

## 2026-12-10: Tooling (`0e5de2c`, `8880f59`, `a239640`)

- Installed the `threejs-*` agent skills in `.claude/skills/` (pinned in `skills-lock.json`), including
  `scripts/inspect-threejs-canvas.mjs` for canvas pixel checks (`npm run inspect:canvas`).
- Added `CLAUDE.md`: game/3D/UI work must go through those skills, UI text stays Vietnamese, code and docs
  in English, run `npm run typecheck` and `npm test` before calling work done, and verify visual changes in
  a real browser.

---

## 0.1.0: 2026-12-10: Initial release (`f98b8c3`)

The first commit brought in the whole app. Feature map below, with code pointers.

### Rooms and access
- **Tạo phòng mới** opens a room at `/r/<code>`; only that button creates rooms. An old link to a room
  that is gone shows **"Phòng đã đóng"** with a way home.
- Rooms live **in RAM** (no database). An empty room is deleted after 10 min (GC runs every minute), and
  a server restart or deploy clears every room. Run a **single instance**.
- The first person in is the **host**; when the host leaves, the longest-present member takes over.
- **Reconnect**: a member who drops (or whose server restarted) rejoins automatically within 10 min using a
  rejoin token, recreating the room if needed.
- **Access modes** (host only): Open / Password / Approve (knock, host lets people in).
- **Vote kick**: more than half of the others within 30 s, one vote at a time; kicked users may come back
  via the link.
- Code: `src/server/Room.ts` (`join`, `leave`, `admit`, kick vote), `RoomManager.ts` (create, GC),
  `src/client/App.ts` (routing, rejoin), `src/client/ui/JoinGate.ts`, `Landing.ts`.

### Synced playback
- No audio is relayed. Every browser plays the official embed (YouTube IFrame API, SoundCloud Widget).
- **The server owns the clock**: playback is `{ item, startedAt, pausedAt, duration }`. Clients estimate
  their offset to the server NTP-style (`src/client/net/ClockSync.ts`), compare positions every second,
  and seek or nudge the rate to stay aligned (`src/client/media/SyncEngine.ts`).
- The server advances tracks on its own timer from the reported duration. It **never trusts a client's
  `ended` event**.
- An embed failure (YouTube 101/150…) skips the track only when **most of the room** fails.
- **Vote skip** needs > 50% of people online. Whoever added a track may remove it; host and DJ may pause,
  seek, skip, remove and promote.
- **AutoMix**: near the end, the next track is announced 2.5 s ahead and crossfades in (equal-power, two
  player "decks" per client). Length Off / 5 / 10 / 15 s (default 10), plus a **🔀 Mix** button to mix now.
  No beat-matching (embeds expose no audio). iOS can't set embed volume, so it hard-cuts there.
- Code: `src/server/Room.ts` (`advance`, `scheduleEnd`, `report`), `src/client/media/*`
  (`YouTubeAdapter`, `SoundCloudAdapter`, `PlayerAdapter`, `SyncEngine`), `src/shared/media.ts` (link parsing).

### Queue and search
- Karaoke-style **search** by song or artist (YouTube via `youtubei.js`: no API key, cached 30 min on the
  server; unofficial, so update the package if YouTube breaks it). Pasting a YouTube / SoundCloud link adds
  it directly; metadata comes from oEmbed.
- Limits: 100 tracks per room, 10 per person (15 since the playlist change), 3 h max duration (`LIMITS` in `src/shared/protocol.ts`).
- Anyone can remove an unplayed track; the chat says who removed whose.
- Code: `src/server/search.ts`, `oembed.ts`, `src/client/ui/QueuePanel.ts`.

### The 3D lounge
- Three.js scene: a raised stage with a giant screen, speakers and DJ decks; a boxing ring ("fight club");
  a bar with stools; sofas, armchairs and tables; plants, floor lamps, neon signs and night-city windows.
- **Stage screen**: the YouTube video is a real `<iframe>` placed in 3D with `CSS3DRenderer` *behind* a
  transparent WebGL canvas, which punches a hole where the screen is. SoundCloud and idle states are drawn
  into a canvas texture.
- Stage lights take the **accent colour** of the current thumbnail (it also tints the UI via `--accent`).
- Static meshes are merged per material (`bakeStatic`) to keep draw calls low.
- Code: `src/client/game/LoungeGame.ts` (renderer, loop, camera, input), `src/client/world/Lounge.ts`,
  `StageScreen.ts`, `StageFx.ts`, `BurstFx.ts`, `textures.ts`, `colliders.ts`.

### Avatars
- **Chọn nhân vật** screen with a live 3D preview: 9 colours and 4 accessory slots (13 hats, 6 face, 6
  neck, 6 back items) or 🎲 random. Capes, wings, scarves, halo, jetpack flames and balloons animate.
- Procedural, rig-free animation: walk cycle, idle breathing, emote layer blending, hops between levels.
- Name tags, chat bubbles, badges (host, mic, DJ), HP bars and "speaking" rings are DOM labels
  (`CSS2DRenderer`).
- Code: `src/client/entities/Avatar.ts`, `accessories.ts`, `emotes.ts`, `AvatarManager.ts`, `drinks.ts`.

### Controls
- Third-person camera: drag or one-finger swipe to orbit, ← / → to turn, wheel or pinch to zoom. The
  camera never leaves the room.
- Click or tap the floor to walk there, or use WASD / arrow keys (W follows the camera).
- **E** interacts with whatever is near: sit and stand (sofa, bar stool, armchair), hop on and off the
  stage, take or leave the DJ decks, enter and leave the ring, order at the bar.
- **F7** opens the emote wheel (1–8, 0 to stop): dance, hip-hop, breakdance, robot, rave (looping); wave,
  clap, jump (one-shot). Everyone sees them, including late joiners.
- **F** punch, **C** cheers, **Enter** chat, **M** mic. Touch layout on phones.

### Social
- **Chat** panel plus bubbles above heads (history 50, max 200 characters).
- **Reactions** 🔥❤️😂👏😮🎉 float up from your avatar; ≥ 8 within 3 s turns into a reaction storm.
- **Bar**: order beer, milk tea, salt coffee or soda; the cup shows in your hand. **C** starts a
  "1… 2… 3… DÔ!" cheers that anyone holding a drink nearby can join. Getting punched spills it.
- **Fighting**: outside the ring a punch only shoves. Inside it there are 100 HP, 9–16 damage per hit,
  and a KO at 0 (4 s down, stars, bell). Leaving the ring heals you. People sitting, DJing or on another
  level can't be hit.
- **DJ booth** (one DJ at a time, with host-level music rights): air horn, strobe, confetti, smoke,
  rainbow lights for the whole room.

### Voice
- WebRTC **P2P mesh** (audio never touches the server): spatial, so near is loud, far is quiet, with
  left / right panning.
- **Karaoke**: on stage with the mic on, the whole room hears you evenly, with a little reverb.
- Needs HTTPS or localhost. Set `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` for strict networks.
  Comfortable up to ~8–10 open mics.
- Code: `src/client/media/VoiceChat.ts`, `audio.ts` (SFX and voice effects).

### UI
- All user-facing text is Vietnamese. Responsive desktop and mobile layout; collapsible Chat and Queue
  panels (remembered per browser).
- **Now playing** card with progress, controls and per-person volume (also applies to SFX).
- **Floating player** (⧉): always-on-top Picture-in-Picture window with video, title and controls, on
  Chrome / Edge desktop (Document PiP API).
- Code: `src/client/ui/*` (`NowPlaying`, `MiniPlayer`, `ChatPanel`, `QueuePanel`, `EmoteWheel`,
  `styles.css`).

### Server and ops
- Express + Socket.IO in one Node process serving the built frontend and the WebSocket.
- `GET /health` returns counts only (no room codes). `GET /api/img` is an image proxy for thumbnails
  (CORS-safe colour sampling).
- Per-socket **token-bucket rate limits** for every event type (`src/server/rateLimit.ts`). Positions are
  batched per room on a timer.
- Deploy: `Dockerfile` and `render.yaml` (Render free plan, Singapore, health check). The free plan sleeps
  after 15 min idle; the first visitor waits ~30–60 s.

### Developer tooling
- `npm run dev` runs Vite on :5188 and the server on :3001. Add `?debug` to the URL for sync drift, clock
  offset, draw calls, fps and pixel ratio, and `window.__lounge` in the console.
- Unit tests with Vitest (`tests/unit`). E2E with Playwright (`tests/e2e`) using 2–3 browsers per room and
  a fake YouTube API (`fake-youtube.js`), because YouTube refuses to play in automated browsers.

---

## Known limitations (good first issues)

- **Deploys and restarts wipe every room**: queue, now playing, chat, lock settings. People reconnect
  automatically but must re-add music. Deploy when rooms are empty.
- **An empty room keeps "playing"**: if everyone leaves, the server advances the current track when it ends
  (consuming the queue) and then sits on a track with an unknown duration while its clock runs. People
  back within 10 min resume at a shifted position. Fix idea: pause when the room empties, resume on the
  first join.
- **A password or approval room is open while empty**: `Room.admit()` lets anyone in when there are no
  members, and they become host.
- **Single instance only**: scaling out needs sticky sessions and the Socket.IO Redis adapter, plus
  shared room state.
- **Search depends on an unofficial YouTube API** (`youtubei.js`). Pasting links always works.
