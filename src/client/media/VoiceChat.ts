import type { IceServer } from '../../shared/protocol';
import { audioCtx } from './audio';

/**
 * Peer-to-peer voice (WebRTC mesh) with positional audio.
 *
 * A connection exists between two people whenever at least one of them has the mic on; both
 * sides apply the same rule, so they create/close their halves together. Negotiation follows
 * MDN's "perfect negotiation" pattern (polite peer = smaller socket id).
 *
 * Audio of each remote voice goes source → (panner | direct + reverb) → voice bus. Someone on
 * the stage with the mic on is a karaoke singer: everyone hears them clearly with some room reverb.
 */

type SignalData = { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null };

type Voice = {
  el: HTMLAudioElement;
  src: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  panner: PannerNode;
  spatial: GainNode;
  direct: GainNode;
  send: GainNode;
};

type Peer = {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  settingAnswer: boolean;
  voice: Voice | null;
};

export type ListenerPose = { x: number; y: number; z: number; fx: number; fz: number };
export type SourcePose = { x: number; y: number; z: number; singer: boolean };

const SPEAK_RMS = 0.018;

export class VoiceChat {
  private selfId = '';
  private ice: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
  private readonly peers = new Map<string, Peer>();
  private readonly remoteMic = new Map<string, boolean>();
  private stream: MediaStream | null = null;
  private localAnalyser: AnalyserNode | null = null;
  private bus: GainNode | null = null;
  private reverb: ConvolverNode | null = null;
  private readonly buf = new Float32Array(512);
  private readonly speaking = new Map<string, number>();
  micOn = false;
  /** Fires when someone starts/stops talking (memberId, or selfId for us). */
  onSpeaking: (memberId: string, on: boolean) => void = () => {};

  constructor(private readonly send: (to: string, data: SignalData) => void) {}

  setSelf(id: string, ice?: IceServer[]): void {
    if (this.selfId && this.selfId !== id) this.closeAll(); // reconnected with a new socket id
    this.selfId = id;
    if (ice?.length) this.ice = ice;
  }

  private graph(): { c: AudioContext; bus: GainNode; reverb: ConvolverNode } {
    const c = audioCtx();
    if (!this.bus) {
      this.bus = c.createGain();
      this.bus.gain.value = 1;
      this.bus.connect(c.destination);
      this.reverb = c.createConvolver();
      this.reverb.buffer = impulse(c, 1.9);
      this.reverb.connect(this.bus);
    }
    return { c, bus: this.bus, reverb: this.reverb! };
  }

  /** Turn our mic on/off. Resolves false if the browser/user refused. */
  async setMic(on: boolean): Promise<boolean> {
    if (on === this.micOn) return true;
    if (on) {
      if (!navigator.mediaDevices?.getUserMedia) return false;
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch {
        return false;
      }
      const { c } = this.graph();
      this.localAnalyser = c.createAnalyser();
      this.localAnalyser.fftSize = 512;
      c.createMediaStreamSource(this.stream).connect(this.localAnalyser);
    } else {
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
      this.localAnalyser = null;
      this.setSpeaking(this.selfId, false);
    }
    this.micOn = on;
    // The rule "connected if either has a mic" changed for every pair: rebuild.
    this.closeAll();
    this.reconcile();
    return true;
  }

  /** Current roster (without us). */
  setMembers(list: { id: string; mic: boolean }[]): void {
    const seen = new Set<string>();
    for (const m of list) {
      if (m.id === this.selfId) continue;
      seen.add(m.id);
      const prev = this.remoteMic.get(m.id);
      this.remoteMic.set(m.id, m.mic);
      if (prev !== undefined && prev !== m.mic) this.close(m.id);
    }
    for (const id of [...this.remoteMic.keys()]) {
      if (!seen.has(id)) {
        this.remoteMic.delete(id);
        this.close(id);
      }
    }
    this.reconcile();
  }

  setRemoteMic(id: string, on: boolean): void {
    if (id === this.selfId) return;
    if (this.remoteMic.get(id) === on) return;
    this.remoteMic.set(id, on);
    this.close(id); // re-handshake with the new set of tracks
    this.reconcile();
  }

  private wanted(id: string): boolean {
    return this.micOn || !!this.remoteMic.get(id);
  }

  private reconcile(): void {
    if (!this.selfId) return;
    for (const id of this.remoteMic.keys()) {
      if (this.wanted(id) && !this.peers.has(id)) this.open(id);
      else if (!this.wanted(id) && this.peers.has(id)) this.close(id);
    }
  }

  private open(id: string): Peer {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    const peer: Peer = {
      id,
      pc,
      polite: this.selfId < id,
      makingOffer: false,
      ignoreOffer: false,
      settingAnswer: false,
      voice: null,
    };
    this.peers.set(id, peer);
    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        if (pc.localDescription) this.send(id, { description: pc.localDescription.toJSON() });
      } catch (err) {
        console.warn('[voice] offer failed', err);
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => this.send(id, { candidate: candidate ? candidate.toJSON() : null });
    pc.ontrack = (e) => this.attach(peer, e.streams[0] ?? new MediaStream([e.track]));
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') pc.restartIce();
    };
    if (this.stream) for (const track of this.stream.getAudioTracks()) pc.addTrack(track, this.stream);
    return peer;
  }

  private close(id: string): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.pc.onnegotiationneeded = null;
    peer.pc.onicecandidate = null;
    peer.pc.ontrack = null;
    peer.pc.close();
    this.detach(peer);
    this.setSpeaking(id, false);
  }

  private closeAll(): void {
    for (const id of [...this.peers.keys()]) this.close(id);
  }

  async onSignal(from: string, data: SignalData): Promise<void> {
    let peer = this.peers.get(from);
    if (!peer) {
      if (!data?.description || data.description.type !== 'offer') return;
      peer = this.open(from); // they have a mic we did not know about yet
    }
    const pc = peer.pc;
    try {
      if (data.description) {
        const d = data.description;
        const readyForOffer = !peer.makingOffer && (pc.signalingState === 'stable' || peer.settingAnswer);
        const collision = d.type === 'offer' && !readyForOffer;
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        peer.settingAnswer = d.type === 'answer';
        await pc.setRemoteDescription(d);
        peer.settingAnswer = false;
        if (d.type === 'offer') {
          await pc.setLocalDescription();
          if (pc.localDescription) this.send(from, { description: pc.localDescription.toJSON() });
        }
      } else if (data.candidate !== undefined) {
        try {
          await pc.addIceCandidate(data.candidate ?? undefined);
        } catch (err) {
          if (!peer.ignoreOffer) console.debug('[voice] candidate dropped', err);
        }
      }
    } catch (err) {
      console.warn('[voice] signal failed', err);
    }
  }

  private attach(peer: Peer, stream: MediaStream): void {
    if (peer.voice) return;
    const { c, bus, reverb } = this.graph();
    // Chrome only pulls remote WebRTC audio into WebAudio if a media element is consuming it.
    const el = new Audio();
    el.srcObject = stream;
    el.muted = true;
    void el.play().catch(() => {});
    const src = c.createMediaStreamSource(stream);
    const analyser = c.createAnalyser();
    analyser.fftSize = 512;
    const panner = c.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 2.5;
    panner.rolloffFactor = 1.3;
    panner.maxDistance = 60;
    const spatial = c.createGain();
    const direct = c.createGain();
    direct.gain.value = 0;
    const send = c.createGain();
    send.gain.value = 0;
    src.connect(analyser);
    src.connect(spatial).connect(panner).connect(bus);
    src.connect(direct).connect(bus);
    direct.connect(send).connect(reverb);
    peer.voice = { el, src, analyser, panner, spatial, direct, send };
  }

  private detach(peer: Peer): void {
    const v = peer.voice;
    if (!v) return;
    v.src.disconnect();
    v.spatial.disconnect();
    v.direct.disconnect();
    v.send.disconnect();
    v.panner.disconnect();
    v.el.srcObject = null;
    peer.voice = null;
  }

  /** Per frame: move the listener/sources and detect who is talking. */
  update(listener: ListenerPose | null, source: (id: string) => SourcePose | null): void {
    if (!this.bus) return;
    const c = audioCtx();
    const t = c.currentTime;
    if (listener) {
      const l = c.listener;
      if (l.positionX) {
        l.positionX.setTargetAtTime(listener.x, t, 0.05);
        l.positionY.setTargetAtTime(listener.y, t, 0.05);
        l.positionZ.setTargetAtTime(listener.z, t, 0.05);
        l.forwardX.setTargetAtTime(listener.fx, t, 0.05);
        l.forwardY.setTargetAtTime(0, t, 0.05);
        l.forwardZ.setTargetAtTime(listener.fz, t, 0.05);
        l.upX.value = 0;
        l.upY.value = 1;
        l.upZ.value = 0;
      } else {
        l.setPosition(listener.x, listener.y, listener.z);
        l.setOrientation(listener.fx, 0, listener.fz, 0, 1, 0);
      }
    }
    for (const peer of this.peers.values()) {
      const v = peer.voice;
      if (!v) continue;
      const s = source(peer.id);
      if (s) {
        if (v.panner.positionX) {
          v.panner.positionX.setTargetAtTime(s.x, t, 0.05);
          v.panner.positionY.setTargetAtTime(s.y, t, 0.05);
          v.panner.positionZ.setTargetAtTime(s.z, t, 0.05);
        } else v.panner.setPosition(s.x, s.y, s.z);
        // Karaoke: singers on stage are heard by the whole room, with a touch of reverb.
        v.spatial.gain.setTargetAtTime(s.singer ? 0 : 1, t, 0.15);
        v.direct.gain.setTargetAtTime(s.singer ? 1.1 : 0, t, 0.15);
        v.send.gain.setTargetAtTime(s.singer ? 0.35 : 0, t, 0.15);
      }
      this.setSpeaking(peer.id, this.loud(v.analyser));
    }
    if (this.localAnalyser) this.setSpeaking(this.selfId, this.loud(this.localAnalyser));
  }

  private loud(a: AnalyserNode): boolean {
    a.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
    return Math.sqrt(sum / this.buf.length) > SPEAK_RMS;
  }

  /** With a short hold so the indicator does not flicker between syllables. */
  private setSpeaking(id: string, loud: boolean): void {
    const now = performance.now();
    const until = this.speaking.get(id);
    if (loud) {
      if (until === undefined) this.onSpeaking(id, true);
      this.speaking.set(id, now + 350);
    } else if (until !== undefined && now > until) {
      this.speaking.delete(id);
      this.onSpeaking(id, false);
    }
  }

  dispose(): void {
    this.closeAll();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.micOn = false;
  }
}

/** Small-hall impulse response: decaying stereo noise. */
function impulse(c: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
  }
  return buf;
}
