import { execFile, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import type { Express } from 'express';
import type { QueueItem } from '../shared/protocol';
import type { AnalysisResult } from './audio/analyze';

const run = promisify(execFile);

/** Bump when the analyzer changes so stale cached results are recomputed. */
export const ANALYZER_VERSION = 3;
const SAMPLE_RATE = 22050;
const MAX_SECONDS = 900;
const MAX_JOBS = 2;
const MAX_CACHED_ANALYSES = 5000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const ANALYSIS_TIMEOUT_MS = 90_000;

export type LinkTrack = {
  /** Where room members stream the audio from, or null when only the analysis is available. */
  url: string | null;
  analysis: AnalysisResult;
};

/** What Room needs from link audio: analysis (cached or fresh) and a short-lived stream. */
export type LinkAudioProvider = {
  cached(item: QueueItem): AnalysisResult | undefined;
  request(item: QueueItem, inUse: () => boolean): Promise<LinkTrack | null>;
};

type Asset = { token: string; path: string; users: Array<() => boolean> };

/** A canonical, safe URL for yt-dlp, and the cache key for the link. Null for anything else. */
export function linkSource(item: Pick<QueueItem, 'source' | 'mediaId' | 'live'>): { key: string; url: string } | null {
  if (item.live) return null;
  if (item.source === 'youtube') {
    if (!/^[\w-]{11}$/.test(item.mediaId)) return null;
    return { key: `youtube:${item.mediaId}`, url: `https://www.youtube.com/watch?v=${item.mediaId}` };
  }
  if (item.source === 'soundcloud') {
    try {
      const u = new URL(item.mediaId);
      if (u.protocol !== 'https:' || !/(^|\.)soundcloud\.com$/.test(u.hostname)) return null;
      return { key: `soundcloud:${u.origin}${u.pathname}`, url: `${u.origin}${u.pathname}` };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Whether a command-line tool can be used. A slow answer still counts: after a reboot with a busy disk
 * yt-dlp needed over 10 s to start, and treating that as missing turned AutoMix off until a restart.
 * If the tool really is broken, each download fails on its own and that track keeps its embed.
 */
export function toolInstalled(bin: string, versionArg: string, timeoutMs = 10_000): boolean {
  const { status, error } = spawnSync(bin, [versionArg], { stdio: 'ignore', timeout: timeoutMs });
  if ((error as NodeJS.ErrnoException | undefined)?.code !== 'ETIMEDOUT') return status === 0;
  console.warn(`AutoMix: ${bin} is slow to start (over ${timeoutMs} ms); assuming it works.`);
  return true;
}

/**
 * AutoMix for pasted links. Downloads a queued track's audio with yt-dlp, analyzes it once
 * (silence, beats, tempo, key) and serves the audio to the room while the track is queued or
 * playing. The audio file is deleted as soon as no room needs it; the analysis is kept on disk per
 * link, so a repeat only downloads again (no analysis) — and still mixes from the analysis alone
 * if that download fails.
 */
export class LinkAudio implements LinkAudioProvider {
  private readonly analyses = new Map<string, AnalysisResult>();
  private readonly assets = new Map<string, Asset>();
  private readonly byToken = new Map<string, Asset>();
  private readonly inflight = new Map<string, Promise<LinkTrack | null>>();
  private readonly waiting: Array<() => void> = [];
  private jobs = 0;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly audioDir: string;
  private readonly cacheFile: string;

  static setup(app: Express, dataDir: string): LinkAudio | undefined {
    if (process.env.LINK_AUDIO === 'off') return undefined;
    const ytdlp = process.env.YTDLP_BIN || 'yt-dlp';
    if (!toolInstalled(ytdlp, '--version') || !toolInstalled('ffmpeg', '-version')) {
      console.warn('AutoMix for links is off: yt-dlp and ffmpeg must be installed (or set YTDLP_BIN).');
      return undefined;
    }
    return new LinkAudio(app, dataDir, ytdlp);
  }

  private constructor(app: Express, dataDir: string, private readonly ytdlp: string) {
    mkdirSync(dataDir, { recursive: true });
    this.cacheFile = join(dataDir, 'audio-analysis.json');
    this.load();
    this.audioDir = mkdtempSync(join(tmpdir(), 'music-dog-links-'));
    process.once('exit', () => rmSync(this.audioDir, { recursive: true, force: true }));
    setInterval(() => this.sweep(), 20_000).unref();

    app.get('/api/audio/link/:token', (req, res) => {
      const asset = this.byToken.get(req.params.token);
      if (!asset || !this.inUse(asset)) {
        res.status(404).end();
        return;
      }
      res.set({ 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      res.sendFile(asset.path);
    });
  }

  cached(item: QueueItem): AnalysisResult | undefined {
    const src = linkSource(item);
    return src ? this.analyses.get(src.key) : undefined;
  }

  request(item: QueueItem, inUse: () => boolean): Promise<LinkTrack | null> {
    const src = linkSource(item);
    if (!src) return Promise.resolve(null);
    const asset = this.assets.get(src.key);
    const analysis = this.analyses.get(src.key);
    if (asset && analysis) {
      asset.users.push(inUse);
      return Promise.resolve({ url: this.urlOf(asset), analysis });
    }
    let job = this.inflight.get(src.key);
    if (!job) {
      job = this.ingest(src.key, src.url).finally(() => this.inflight.delete(src.key));
      this.inflight.set(src.key, job);
    }
    return job.then((track) => {
      const a = this.assets.get(src.key);
      if (a) a.users.push(inUse);
      return track;
    });
  }

  // ---------- pipeline ----------

  private async ingest(key: string, url: string): Promise<LinkTrack | null> {
    await this.slot();
    const work = join(this.audioDir, randomBytes(9).toString('base64url'));
    try {
      await mkdir(work, { mode: 0o700 });
      const known = this.analyses.get(key);
      let path: string | null = null;
      try {
        path = await this.download(url, work);
      } catch (error) {
        const e = error as { stderr?: string; message?: string };
        console.warn(`AutoMix: download failed for ${key}:`, (e.stderr || e.message || '').trim().slice(-300));
        // No audio to stream; the cached analysis still trims silence and times the fade.
        return known ? { url: null, analysis: known } : null;
      }
      const analysis = known ?? (await this.analyze(path));
      if (!known) this.remember(key, analysis);
      const finalPath = join(this.audioDir, `${randomBytes(18).toString('base64url')}.mp3`);
      await rename(path, finalPath);
      const asset: Asset = { token: randomBytes(18).toString('base64url'), path: finalPath, users: [] };
      this.assets.set(key, asset);
      this.byToken.set(asset.token, asset);
      return { url: this.urlOf(asset), analysis };
    } catch (error) {
      console.warn(`AutoMix: could not prepare ${key}:`, (error as Error).message?.slice(0, 300));
      return null;
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => {});
      this.release();
    }
  }

  /** yt-dlp → one bounded MP3 that every browser can decode and seek. */
  private async download(url: string, work: string): Promise<string> {
    await run(this.ytdlp, [
      '--no-playlist', '--no-warnings', '--quiet', '--no-progress', '--no-cache-dir',
      '--js-runtimes', 'node',
      '-f', 'bestaudio/best', '--max-filesize', '80M',
      '--match-filter', `!is_live & duration <= ${MAX_SECONDS}`,
      '-o', join(work, 'src.%(ext)s'), '--', url,
    ], { timeout: DOWNLOAD_TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer: 1 << 20 });
    const source = (await readdir(work)).find((f) => f.startsWith('src.'));
    if (!source) throw new Error('yt-dlp produced no file (too long, live, or unavailable)');
    const out = join(work, 'track.mp3');
    await run('ffmpeg', [
      '-nostdin', '-v', 'error', '-i', join(work, source), '-map', '0:a:0', '-vn',
      '-map_metadata', '-1', '-t', String(MAX_SECONDS), '-ac', '2', '-ar', '44100', '-b:a', '160k',
      '-f', 'mp3', out,
    ], { timeout: 120_000, killSignal: 'SIGKILL' });
    return out;
  }

  /** Decode the exact file that will be served, so analysis times match what listeners hear. */
  private async analyze(path: string): Promise<AnalysisResult> {
    const { stdout } = await run('ffmpeg', [
      '-nostdin', '-v', 'error', '-i', path, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', 'pipe:1',
    ], { encoding: 'buffer', timeout: 120_000, killSignal: 'SIGKILL', maxBuffer: (MAX_SECONDS + 5) * SAMPLE_RATE * 4 });
    const pcm = stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength - (stdout.byteLength % 4));
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./audio/analysisWorker.ts', import.meta.url), {
        workerData: { pcm, sampleRate: SAMPLE_RATE },
        transferList: [pcm as ArrayBuffer],
        execArgv: ['--import', 'tsx'],
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
      const timer = setTimeout(() => void worker.terminate(), ANALYSIS_TIMEOUT_MS);
      worker.once('message', (result: AnalysisResult) => resolve(result));
      worker.once('error', reject);
      worker.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`analysis worker exited (${code})`));
      });
    });
  }

  // ---------- housekeeping ----------

  private urlOf(asset: Asset): string {
    return `/api/audio/link/${asset.token}`;
  }

  private inUse(asset: Asset): boolean {
    asset.users = asset.users.filter((u) => u());
    return asset.users.length > 0;
  }

  /** Delete audio no room needs any more. The analysis stays. */
  sweep(): void {
    for (const [key, asset] of this.assets) {
      if (this.inUse(asset)) continue;
      this.assets.delete(key);
      this.byToken.delete(asset.token);
      void rm(asset.path, { force: true }).catch(() => {});
    }
  }

  private slot(): Promise<void> {
    if (this.jobs < MAX_JOBS) {
      this.jobs++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiting.push(() => { this.jobs++; resolve(); }));
  }

  private release(): void {
    this.jobs--;
    this.waiting.shift()?.();
  }

  private remember(key: string, analysis: AnalysisResult): void {
    this.analyses.delete(key);
    this.analyses.set(key, analysis);
    while (this.analyses.size > MAX_CACHED_ANALYSES) this.analyses.delete(this.analyses.keys().next().value!);
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, 2000);
  }

  private load(): void {
    if (!existsSync(this.cacheFile)) return;
    try {
      const data = JSON.parse(readFileSync(this.cacheFile, 'utf8')) as { version: number; entries: Record<string, AnalysisResult> };
      if (data.version !== ANALYZER_VERSION) return;
      for (const [k, v] of Object.entries(data.entries)) this.analyses.set(k, v);
    } catch (error) {
      console.warn('AutoMix: ignoring unreadable analysis cache:', (error as Error).message);
    }
  }

  private async save(): Promise<void> {
    const tmp = `${this.cacheFile}.tmp`;
    const round = (xs: number[]) => xs.map((x) => Math.round(x * 1000) / 1000);
    const entries = Object.fromEntries(
      [...this.analyses].map(([k, a]) => [k, { ...a, beats: round(a.beats), downbeats: round(a.downbeats) }]),
    );
    try {
      await writeFile(tmp, JSON.stringify({ version: ANALYZER_VERSION, entries }));
      await rename(tmp, this.cacheFile);
    } catch (error) {
      console.warn('AutoMix: could not save the analysis cache:', (error as Error).message);
    }
  }
}
