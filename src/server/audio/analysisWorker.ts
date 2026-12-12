import { parentPort, workerData } from 'node:worker_threads';
import { analyzePcm } from './analyze';

// Runs off the main thread: a 10-minute track takes a few seconds of pure CPU.
const { pcm, sampleRate } = workerData as { pcm: ArrayBuffer; sampleRate: number };
parentPort!.postMessage(analyzePcm(new Float32Array(pcm), sampleRate));
