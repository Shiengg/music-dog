import express from 'express';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { validPlaybackMetrics } from '../shared/playbackMetrics';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import type { ClientToServerEvents, IceServer, ServerToClientEvents } from '../shared/protocol';
import { resolveMedia } from './oembed';
import { createLimits } from './rateLimit';
import { fetchPlaylist, searchYouTube } from './search';
import { parsePlaylistUrl } from '../shared/media';
import { ROOM_ID, RoomManager } from './RoomManager';
import { AudioUploads } from './AudioUploads';
import { LinkAudio } from './LinkAudio';

type SocketData = { roomId?: string };

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '0.0.0.0';
const MAX_REALTIME_CONNECTIONS = 128;
const MAX_ROOM_MEMBERS = 16;
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const distDir = resolve(root, 'dist');

const app = express();
app.disable('x-powered-by');
const httpServer = createServer(app);
httpServer.maxConnections = 256;
const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
  maxHttpBufferSize: 16_000,
  allowRequest: (_req, callback) => {
    const hasCapacity = io.engine.clientsCount < MAX_REALTIME_CONNECTIONS;
    callback(hasCapacity ? null : 'Server at capacity', hasCapacity);
  },
});
const linkAudio = LinkAudio.setup(app, process.env.DATA_DIR || join(root, 'data'));
const rooms = new RoomManager(io, 64, linkAudio);
const uploads = AudioUploads.setup(app, root);

// Voice chat: public STUN always; add a TURN relay for people behind strict NATs with
// TURN_URLS (comma separated), TURN_USERNAME and TURN_CREDENTIAL.
const iceServers: IceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
if (process.env.TURN_URLS) {
  iceServers.push({
    urls: process.env.TURN_URLS.split(',').map((u) => u.trim()),
    username: process.env.TURN_USERNAME,
    credential: process.env.TURN_CREDENTIAL,
  });
}

// Health check for the host (Render: healthCheckPath). Cheap on purpose: it must answer in < 5 s
// even when busy, or the platform restarts the instance and every room (kept in RAM) is lost.
// Counts only, never room codes.
app.get('/health', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, uptime: Math.round(process.uptime()), ...rooms.stats() });
});

const loopDelay = monitorEventLoopDelay({ resolution: 50 });
loopDelay.enable();
setInterval(() => {
  const stats = rooms.stats();
  if (stats.people) {
    console.info('[playback:server]', JSON.stringify({
      ...stats, rssMB: Math.round(process.memoryUsage().rss / 1048576),
      loopLagMs: Math.max(0, Math.round(loopDelay.max / 1e6) - 50),
    }));
  }
  loopDelay.reset();
}, 60_000).unref();

// Thumbnail proxy so artwork can be used as a WebGL texture without CORS trouble.
const IMG_HOSTS = /^(i\.ytimg\.com|i[0-9]\.sndcdn\.com)$/;
app.get('/api/img', async (req, res) => {
  const raw = typeof req.query.u === 'string' ? req.query.u : '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    res.status(400).end();
    return;
  }
  if (url.protocol !== 'https:' || !IMG_HOSTS.test(url.hostname)) {
    res.status(403).end();
    return;
  }
  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(6000) });
    const type = upstream.headers.get('content-type') ?? '';
    const length = Number(upstream.headers.get('content-length') ?? 0);
    if (!upstream.ok || !type.startsWith('image/') || length > 2_000_000) {
      res.status(502).end();
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > 2_000_000) {
      res.status(502).end();
      return;
    }
    res.setHeader('content-type', type);
    res.setHeader('cache-control', 'public, max-age=86400');
    res.end(buf);
  } catch {
    res.status(504).end();
  }
});

if (existsSync(distDir)) {
  app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  const indexHtml = resolve(distDir, 'index.html');
  app.get(['/', '/r/:roomId'], (_req, res) => res.sendFile(indexHtml));
}

io.on('connection', (socket) => {
  const limits = createLimits();
  const room = () => rooms.get(socket.data.roomId);
  const mediaRoom = (sofa: unknown) => room()?.mediaRoom(socket.id, sofa);

  socket.on('time:ping', (t0, ack) => {
    if (typeof ack !== 'function' || !limits.ping.take()) return;
    ack({ t0: Number(t0) || 0, serverTime: Date.now() });
  });

  socket.on('room:join', (req, ack) => {
    if (typeof ack !== 'function') return;
    if (socket.data.roomId) {
      ack({ ok: false, error: 'Đã ở trong phòng' });
      return;
    }
    const roomId = typeof req?.roomId === 'string' ? req.roomId : '';
    if (!ROOM_ID.test(roomId)) {
      ack({ ok: false, error: 'Mã phòng không hợp lệ' });
      return;
    }
    // Rooms are only opened on purpose ("Tạo phòng mới"); an old link to a cleared room stays closed.
    const existingRoom = rooms.get(roomId);
    if (!existingRoom && req?.create !== true) {
      ack({ ok: false, error: 'Phòng này đã đóng', code: 'closed' });
      return;
    }
    const knocking = (socket.data as { knocking?: string }).knocking === roomId;
    if (!knocking && !limits.join.take()) {
      ack({ ok: false, error: 'Thử lại sau ít phút nhé' });
      return;
    }
    const r = existingRoom ?? rooms.getOrCreate(roomId);
    if (!r) {
      ack({ ok: false, error: 'Máy chủ đã đạt giới hạn số phòng' });
      return;
    }
    if (r.members.size >= MAX_ROOM_MEMBERS) {
      ack({ ok: false, error: 'Phòng đã đầy' });
      return;
    }
    const gate = r.admit(socket.id, req ?? {});
    if (!gate.ok) {
      // Remember which door we knock on, to cancel the request if we leave.
      (socket.data as { knocking?: string }).knocking = gate.code === 'pending' ? roomId : undefined;
      ack({ ok: false, error: gate.error, code: gate.code });
      return;
    }
    (socket.data as { knocking?: string }).knocking = undefined;
    if (gate.replaced) io.sockets.sockets.get(gate.replaced)?.disconnect(true);
    socket.data.roomId = roomId;
    void socket.join(roomId);
    r.join(socket.id, req.name, req.look, req.watch === true);
    ack({ ok: true, data: { ...r.snapshot(socket.id), iceServers } });
  });

  socket.on('room:check', (roomId, ack) => {
    if (typeof ack !== 'function' || !limits.check.take()) return;
    ack(typeof roomId === 'string' && rooms.get(roomId) !== undefined);
  });

  socket.on('move', (pos) => {
    if (!limits.move.take()) return;
    room()?.move(socket.id, Number(pos?.x), Number(pos?.z), pos?.t === undefined ? undefined : Number(pos.t));
  });

  socket.on('emote', (id) => {
    if (!limits.action.take()) return;
    room()?.emote(socket.id, id);
  });

  socket.on('chat:send', (msg, ack) => {
    if (typeof ack !== 'function') return;
    const r = room();
    if (!r) return ack({ ok: false, error: 'Bạn chưa vào phòng' });
    if (!limits.chat.take()) return ack({ ok: false, error: 'Gõ chậm lại chút nhé' });
    ack(r.say(socket.id, msg?.text));
  });

  socket.on('watch:leave', () => room()?.leaveWatch(socket.id));

  socket.on('upload:available', (ack) => {
    if (typeof ack === 'function') ack(!!uploads);
  });

  socket.on('upload:prepare', (req, ack) => {
    if (typeof ack !== 'function') return;
    const sofa = req?.sofa;
    const r = mediaRoom(sofa);
    if (!r || !uploads) return ack({ ok: false, error: 'Phòng chưa hỗ trợ tải nhạc' });
    if (!limits.add.take()) return ack({ ok: false, error: 'Thêm bài chậm lại chút nhé' });
    const error = r.canAdd(socket.id);
    if (error) return ack({ ok: false, error });
    ack(uploads.prepare(r, () => mediaRoom(sofa), socket.id, req?.name));
  });

  socket.on('queue:add', async (req, ack) => {
    if (typeof ack !== 'function') return;
    const r = mediaRoom(req?.sofa);
    if (!r) return ack({ ok: false, error: 'Bạn chưa vào phòng' });
    if (!limits.add.take()) return ack({ ok: false, error: 'Thêm bài chậm lại chút nhé' });
    const pre = r.canAdd(socket.id);
    if (pre) return ack({ ok: false, error: pre });
    const url = String(req?.url ?? '');
    const listId = parsePlaylistUrl(url);
    if (listId) {
      const list = await fetchPlaylist(listId);
      if (!list.ok) return ack(list);
      if (mediaRoom(req?.sofa) !== r) return ack({ ok: false, error: 'Bạn đã đổi khu xem' });
      const items = list.tracks.map((t) => ({
        source: 'youtube' as const,
        mediaId: t.mediaId,
        url: `https://www.youtube.com/watch?v=${t.mediaId}`,
        title: t.title,
        author: t.author,
        thumbnail: `https://i.ytimg.com/vi/${t.mediaId}/hqdefault.jpg`,
      }));
      return ack(r.addMany(socket.id, items, list.title, list.more));
    }
    const result = await resolveMedia(url);
    if (!result.ok) return ack(result);
    if (mediaRoom(req?.sofa) !== r) return ack({ ok: false, error: 'Bạn đã đổi khu xem' });
    ack(r.add(socket.id, result.item));
  });

  socket.on('search', async (req, ack) => {
    if (typeof ack !== 'function') return;
    if (!room()) return ack({ ok: false, error: 'Bạn chưa vào phòng' });
    if (!limits.search.take()) return ack({ ok: false, error: 'Tìm chậm lại chút nhé' });
    ack(await searchYouTube(req?.q));
  });

  socket.on('queue:remove', (req) => {
    if (!limits.action.take()) return;
    mediaRoom(req?.sofa)?.remove(socket.id, String(req?.itemId ?? ''));
  });

  socket.on('queue:removeBatch', (req) => {
    if (!limits.action.take()) return;
    mediaRoom(req?.sofa)?.removeBatch(socket.id, String(req?.batchId ?? '').slice(0, 20));
  });

  socket.on('skip:vote', (sofa) => {
    if (!limits.action.take()) return;
    mediaRoom(sofa)?.voteSkip(socket.id);
  });
  socket.on('host:skip', (sofa) => limits.action.take() && mediaRoom(sofa)?.hostSkip(socket.id));
  socket.on('mix:now', (sofa) => limits.action.take() && mediaRoom(sofa)?.mixNow(socket.id));
  socket.on('mix:set', (sec, sofa) => limits.action.take() && mediaRoom(sofa)?.setMix(socket.id, Number(sec)));
  socket.on('host:pause', (sofa) => limits.action.take() && mediaRoom(sofa)?.pause(socket.id));
  socket.on('host:resume', (sofa) => limits.action.take() && mediaRoom(sofa)?.resume(socket.id));
  socket.on('host:seek', (req) => limits.action.take() && mediaRoom(req?.sofa)?.seek(socket.id, Number(req?.sec)));

  socket.on('mic', (on) => limits.action.take() && room()?.setMic(socket.id, on));

  // WebRTC signalling relay, only between people in the same room.
  socket.on('rtc:signal', (msg) => {
    if (!limits.signal.take()) return;
    const r = room();
    const to = typeof msg?.to === 'string' ? msg.to : '';
    if (!r || !r.members.has(socket.id) || !r.members.has(to) || to === socket.id) return;
    io.to(to).emit('rtc:signal', { from: socket.id, data: msg.data });
  });

  socket.on('punch', (req) => limits.punch.take() && room()?.punch(socket.id, Number(req?.dir)));
  socket.on('jump', () => limits.jump.take() && room()?.jump(socket.id));
  socket.on('dj:claim', () => limits.action.take() && room()?.claimDj(socket.id));
  socket.on('dj:leave', () => limits.action.take() && room()?.leaveDj(socket.id));
  socket.on('dj:fx', (fx) => limits.fx.take() && room()?.djFx(socket.id, fx));
  socket.on('queue:promote', (req) => limits.action.take() && mediaRoom(req?.sofa)?.promote(socket.id, String(req?.itemId ?? '')));
  socket.on('dance:act', (action, ack) => {
    if (typeof ack !== 'function') return;
    const r = room();
    if (!r) return ack({ ok: false, error: 'Bạn chưa vào phòng' });
    if (action?.type !== 'leave' && !limits.action.take()) return ack({ ok: false, error: 'Chậm lại chút nhé' });
    ack(r.danceAction(socket.id, action));
  });
  socket.on('cards:act', (action, ack) => {
    if (typeof ack !== 'function') return;
    const r = room();
    const member = r?.members.get(socket.id);
    if (!r || !member) return ack({ ok: false, error: 'Bạn chưa vào phòng' });
    if (!limits.action.take()) return ack({ ok: false, error: 'Chậm lại chút nhé' });
    ack(r.cards.act(member, action));
  });
  socket.on('pool:act', (action, ack) => {
    if (typeof ack !== 'function') return;
    const r = room();
    const member = r?.members.get(socket.id);
    if (!r || !member) return ack({ ok: false, error: 'Bạn chưa vào phòng' });
    if (!limits.action.take()) return ack({ ok: false, error: 'Chậm lại chút nhé' });
    ack(r.pool.act(member, action));
  });
  socket.on('kick:start', (req, ack) => {
    if (typeof ack !== 'function') return;
    const r = room();
    if (!r) return ack({ ok: false, error: 'Bạn chưa vào phòng' });
    if (!limits.action.take()) return ack({ ok: false, error: 'Chậm lại chút nhé' });
    ack(r.startKick(socket.id, req?.targetId));
  });
  socket.on('kick:vote', (yes) => limits.action.take() && room()?.voteKick(socket.id, yes));

  socket.on('player:metrics', (metrics) => {
    const r = room();
    if (!r || !limits.metrics.take() || !validPlaybackMetrics(metrics)) return;
    console.info('[playback:client]', JSON.stringify({ room: r.diagnosticId, ...metrics }));
  });

  socket.on('player:report', (req) => {
    if (!limits.action.take()) return;
    const duration = req?.duration === undefined ? undefined : Number(req.duration);
    const error = typeof req?.error === 'string' ? req.error.slice(0, 20) : undefined;
    mediaRoom(req?.sofa)?.report(socket.id, String(req?.itemId ?? ''), duration, error);
  });

  socket.on('drink:set', (d) => limits.action.take() && room()?.setDrink(socket.id, d));
  socket.on('cheers', () => limits.action.take() && room()?.cheersStart(socket.id));
  socket.on('react', (e) => limits.react.take() && room()?.react(socket.id, e));
  socket.on('access:set', (req, ack) => {
    if (typeof ack !== 'function') return;
    const r = room();
    if (!r) return ack({ ok: false, error: 'Bạn chưa vào phòng' });
    if (!limits.action.take()) return ack({ ok: false, error: 'Chậm lại chút nhé' });
    ack(r.setAccess(socket.id, req?.mode, req?.password));
  });
  socket.on('access:decide', (req) => limits.action.take() && room()?.decide(socket.id, req?.id, req?.allow));

  socket.on('disconnect', (reason) => {
    const r = room();
    const member = r?.members.get(socket.id);
    if (r && member) {
      console.info('[playback:disconnect]', JSON.stringify({
        room: r.diagnosticId, reason, connectedSec: Math.round((Date.now() - member.joinedAt) / 1000),
      }));
    }
    const knocking = (socket.data as { knocking?: string }).knocking;
    if (knocking) rooms.get(knocking)?.cancelPending(socket.id);
    room()?.leave(socket.id);
  });
});

httpServer.listen(PORT, HOST, () => {
  console.log(`[lounge] server listening on http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});

const shutdown = () => {
  rooms.dispose();
  io.close();
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
