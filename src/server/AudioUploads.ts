import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import express, { type Express, type Request } from 'express';
import { MAX_AUDIO_UPLOAD_BYTES, type Ack } from '../shared/protocol';
import type { AudioAnalysis } from './beatMix';
import type { Room } from './Room';

const run = promisify(execFile);
const TICKET_MS = 60_000;
const MAX_JOBS = 2;
const MAX_ASSETS = 32;
const MAX_TICKETS = 64;
const MAX_ANALYSES = 64;
const token = () => randomBytes(24).toString('base64url');

type Ticket = { room: Room; currentRoom: () => Room | undefined; memberId: string; title: string; expires: number };
type Asset = { path: string; inUse: () => boolean };

function audioFormat(buffer: Buffer): string | undefined {
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (buffer.toString('ascii', 0, 4) === 'fLaC') return 'flac';
  if (buffer.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (buffer.toString('ascii', 0, 3) === 'ID3' || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0)) return 'mp3';
}

export class AudioUploads {
  private readonly tickets = new Map<string, Ticket>();
  private readonly assets = new Map<string, Asset>();
  private readonly analyses = new Map<string, AudioAnalysis>();
  private jobs = 0;

  static setup(app: Express, root: string): AudioUploads | undefined {
    const python = process.env.BEAT_MIX_PYTHON;
    const model = process.env.BEAT_MIX_MODEL;
    if (!python && !model) {
      app.post('/api/audio/upload/:ticket', (_req, res) => res.status(404).end());
      return;
    }
    if (!python || !model || !isAbsolute(python) || !existsSync(python) || !existsSync(model)) {
      throw new Error('Set BEAT_MIX_PYTHON to an absolute venv Python path and BEAT_MIX_MODEL to a local Beat This! checkpoint.');
    }
    return new AudioUploads(app, python, resolve(model), join(root, 'scripts/analyze-upload.py'));
  }

  private constructor(app: Express, python: string, model: string, script: string) {
    const directory = mkdtempSync(join(tmpdir(), 'music-dog-audio-'));
    const venv = dirname(dirname(python));
    const pythonHome = /^home\s*=\s*(.+)$/m.exec(readFileSync(join(venv, 'pyvenv.cfg'), 'utf8'))?.[1]?.trim();
    if (!pythonHome || !isAbsolute(pythonHome)) throw new Error('BEAT_MIX_PYTHON must point to a virtual environment.');
    const pythonBase = dirname(pythonHome);
    const systemPaths = ['/usr', '/lib', '/lib64', '/bin'].filter(existsSync);
    const binds = [...new Set([...systemPaths, pythonBase, venv])].flatMap((path) => ['--ro-bind', path, path]);
    process.once('exit', () => rmSync(directory, { recursive: true, force: true }));
    setInterval(() => this.sweep(), 30_000).unref();

    const body = express.raw({ type: 'application/octet-stream', limit: MAX_AUDIO_UPLOAD_BYTES, inflate: false });
    app.post('/api/audio/upload/:ticket', (req, res) => {
      res.set('Cache-Control', 'no-store');
      const ticket = this.tickets.get(req.params.ticket);
      this.tickets.delete(req.params.ticket);
      if (!ticket || ticket.expires <= Date.now() || ticket.currentRoom() !== ticket.room) {
        res.status(403).json({ ok: false, error: 'Phiên tải nhạc đã hết hạn' });
        return;
      }
      this.sweep();
      if (this.jobs >= MAX_JOBS || this.assets.size + this.jobs >= MAX_ASSETS) {
        res.status(429).json({ ok: false, error: 'Đang bận xử lý nhạc, thử lại sau' });
        return;
      }
      this.jobs++;
      req.setTimeout(30_000, () => req.destroy());
      const releaseBody = () => { this.jobs--; };
      req.once('close', releaseBody);
      body(req, res, (error?: { status?: number }) => {
        if (req.destroyed && !req.complete) return;
        req.removeListener('close', releaseBody);
        req.setTimeout(0);
        if (error) {
          this.jobs--;
          res.status(error.status === 413 ? 413 : 400).json({ ok: false, error: 'Tệp nhạc không hợp lệ hoặc lớn hơn 20 MB' });
          return;
        }
        void this.accept(req, ticket, directory, { binds, python, model, script })
          .then((answer) => { if (!res.destroyed) res.status(answer.ok ? 200 : 400).json(answer); })
          .finally(() => { this.jobs--; });
      });
    });

    app.get('/api/audio/track/:id', (req, res) => {
      const asset = this.assets.get(req.params.id);
      if (!asset?.inUse()) { res.status(404).end(); return; }
      res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      res.sendFile(asset.path);
    });
  }

  prepare(room: Room, currentRoom: Ticket['currentRoom'], memberId: string, name: unknown): Ack<string> {
    this.sweep();
    const title = typeof name === 'string'
      ? name.replace(/\.[^.]+$/, '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120)
      : '';
    if (this.tickets.size >= MAX_TICKETS) return { ok: false, error: 'Đang bận xử lý nhạc, thử lại sau' };
    const id = token();
    this.tickets.set(id, { room, currentRoom, memberId, title: title || 'Tệp âm thanh', expires: Date.now() + TICKET_MS });
    return { ok: true, data: id };
  }

  private async accept(req: Request, ticket: Ticket, directory: string, worker: {
    binds: string[]; python: string; model: string; script: string;
  }): Promise<Ack> {
    const format = Buffer.isBuffer(req.body) && audioFormat(req.body);
    if (!format) return { ok: false, error: 'Chọn tệp MP3, WAV, FLAC hoặc Ogg' };
    const id = token();
    const work = join(directory, id);
    const path = join(directory, `${id}.mp3`);
    try {
      const hash = createHash('sha256').update(req.body).digest('hex');
      // Cache across repeat uploads by the same room member, without sharing private analysis across rooms.
      const cacheKey = JSON.stringify([ticket.room.id, ticket.memberId, hash]);
      const cached = this.analyses.get(cacheKey);
      await mkdir(work, { mode: 0o700 });
      await writeFile(join(work, 'input'), req.body);
      const { stdout, stderr } = await run('bwrap', [
        '--unshare-all', '--die-with-parent', '--new-session', '--clearenv', '--cap-drop', 'ALL',
        '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'OMP_NUM_THREADS', '1',
        '--setenv', 'OPENBLAS_NUM_THREADS', '1', '--setenv', 'PYTHONDONTWRITEBYTECODE', '1',
        '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', ...worker.binds,
        '--ro-bind', worker.script, '/worker.py', '--ro-bind', worker.model, '/model.ckpt',
        '--bind', work, '/work', '--chdir', '/work', '--',
        worker.python, '/worker.py', format, ...(cached ? ['--skip-analysis'] : []),
      ], { timeout: 95_000, killSignal: 'SIGKILL', maxBuffer: 256_000 });
      if (stderr) console.warn('Audio analysis:', stderr.trim().slice(0, 300));
      const analysis = cached ?? JSON.parse(stdout) as AudioAnalysis;
      if (!cached && analysis.beats.length > 0) {
        if (this.analyses.size >= MAX_ANALYSES) this.analyses.delete(this.analyses.keys().next().value!);
        this.analyses.set(cacheKey, analysis);
      }
      if (ticket.currentRoom() !== ticket.room) return { ok: false, error: 'Bạn đã đổi khu xem' };
      // Never serve a path writable by the sandbox. Copy only a bounded, regular output file.
      const output = await open(join(work, 'track.mp3'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await output.stat();
        if (!info.isFile() || info.size <= 0 || info.size > MAX_AUDIO_UPLOAD_BYTES) throw new Error('Bad audio output');
        await writeFile(path, await output.readFile(), { flag: 'wx', mode: 0o600 });
      } finally {
        await output.close();
      }
      if (ticket.currentRoom() !== ticket.room) return { ok: false, error: 'Bạn đã đổi khu xem' };
      const inUse = () => ticket.room.hasAudioUpload(id);
      this.assets.set(id, { path, inUse });
      const result = ticket.room.add(ticket.memberId, {
        source: 'upload', mediaId: id, url: `/api/audio/track/${id}`, title: ticket.title, author: '', thumbnail: null,
      }, analysis);
      if (!result.ok) this.assets.delete(id);
      return result;
    } catch (error) {
      const failure = error as NodeJS.ErrnoException & { stderr?: string };
      console.warn('Audio upload failed:', failure.code, failure.stderr?.slice(0, 300));
      return { ok: false, error: 'Không xử lý được tệp nhạc (tối đa 10 phút)' };
    } finally {
      await rm(work, { force: true, recursive: true }).catch(() => {});
      if (!this.assets.has(id)) await rm(path, { force: true }).catch(() => {});
    }
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, ticket] of this.tickets) {
      if (ticket.expires <= now || ticket.currentRoom() !== ticket.room) this.tickets.delete(id);
    }
    for (const [id, asset] of this.assets) {
      if (asset.inUse()) continue;
      this.assets.delete(id);
      void rm(asset.path, { force: true }).catch(() => {});
    }
  }
}
