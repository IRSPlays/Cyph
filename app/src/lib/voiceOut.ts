/** His voice, out loud, on every device and in every mode (chat, debrief, lessons): each sentence is streamed from the
 *  server as raw audio and plays from the first chunk. The next sentence is fetched while the current one plays, and the
 *  chunks go to one sink in order. A failure never touches the text on screen; only "voice not set up" says anything. */
import { ipc } from "./ipc";
import { native } from "./native";
import { PcmChunker, RATE, sentences, toFloat32, wavB64 } from "./pcm";
import { toast } from "./toast";

export interface PcmSink {
  push(b: Uint8Array): void;
  /** resolves when everything pushed has been played */
  end(): Promise<void>;
  stop(): void;
  /** a sentence ended: nothing buffered may be joined with the next one */
  cut?(): void;
}

type Ctx = Pick<AudioContext, "currentTime" | "destination" | "createBuffer" | "createBufferSource"> & { resume?: () => Promise<void> };
let shared: Ctx | null = null;

/** WebAudio (PC and iPad): blocks are scheduled back to back, the first with a 60 ms lead. */
export class PcmPlayer implements PcmSink {
  private ctx: Ctx;
  private ch = new PcmChunker(0);
  private nextAt = 0;
  private live = new Set<AudioBufferSourceNode>();
  constructor(ctx?: AudioContext) {
    this.ctx = ctx ?? (shared ??= new AudioContext());
    void this.ctx.resume?.().catch(() => undefined);
  }
  push(b: Uint8Array) {
    for (const block of this.ch.push(b)) this.play(block);
  }
  private play(block: Uint8Array) {
    const f = toFloat32(block);
    if (!f.length) return;
    const buf = this.ctx.createBuffer(1, f.length, RATE);
    buf.getChannelData(0).set(f);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.ctx.destination);
    const at = this.nextAt ? Math.max(this.ctx.currentTime + 0.02, this.nextAt) : this.ctx.currentTime + 0.06;
    src.start(at);
    this.nextAt = at + f.length / RATE;
    this.live.add(src);
    src.onended = () => void this.live.delete(src);
  }
  async end() {
    while (this.nextAt && this.ctx.currentTime < this.nextAt) {
      await new Promise((r) => setTimeout(r, Math.max(20, (this.nextAt - this.ctx.currentTime) * 1000 + 20)));
    }
  }
  stop() {
    this.live.forEach((s) => { try { s.stop(); } catch { /* already over */ } });
    this.live.clear();
    this.nextAt = 0;
  }
}

type Bridge = NonNullable<typeof native>;

/** The phone: the Android player queues small WAVs (each >= 250 ms), so it keeps playing with the screen off. */
export class NativeSink implements PcmSink {
  private ch = new PcmChunker(250);
  private stopped = false;
  /** WAVs handed to the player so far (its started()/finished() count the same things) */
  blocks = 0;
  constructor(private n: Bridge) {
    n.stopPlay();                                         // one voice at a time, and the player's counts start at 0
  }
  push(b: Uint8Array) {
    for (const block of this.ch.push(b)) this.send(block);
  }
  cut() {
    const rest = this.ch.flush();
    if (rest) this.send(rest);
  }
  private send(block: Uint8Array) {
    if (this.stopped) return;
    if (this.n.enqueue(wavB64(block)) >= 0) this.blocks += 1;
  }
  async end() {
    this.cut();
    while (!this.stopped && this.n.finished() < this.blocks) await new Promise((r) => setTimeout(r, 50));
  }
  stop() {
    this.stopped = true;
    this.n.stopPlay();
  }
}

export function sinkForDevice(): PcmSink {
  return native?.enqueue ? new NativeSink(native) : new PcmPlayer();
}

export function streamTts(text: string, sink: PcmSink, signal?: AbortSignal): Promise<void> {
  return ipc.apiStream("/voice/tts/stream", { text }, (b) => sink.push(b), signal);
}

interface Item { text: string; chunks: Uint8Array[]; started: boolean; done: boolean; err: unknown; wake?: () => void }
export interface QueueHooks {
  signal?: AbortSignal;
  onStart?: () => void;
  onFirstAudioMs?: (ms: number) => void;
  /** chunk `b` of sentence `k` is about to go to the sink */
  onChunk?: (k: number, b: Uint8Array) => void;
}

/** Sentences added one by one are spoken in order; sentence k+1 is fetched while k plays (never more than one ahead). */
export class SpeechQueue {
  private items: Item[] = [];
  private cur = 0;
  private closed = false;
  private over = false;
  private pumping = false;
  private began = false;
  private t0 = Date.now();
  private ac = new AbortController();
  private settle!: (ok: boolean) => void;
  readonly result: Promise<boolean>;
  error: { status?: number; detail?: string } | null = null;

  constructor(private sink: PcmSink, private o: QueueHooks = {}) {
    this.result = new Promise((r) => (this.settle = r));
    if (o.signal?.aborted) this.stop();
    else o.signal?.addEventListener("abort", () => this.stop(), { once: true });
  }
  add(text: string) {
    if (this.over || this.closed) return;
    this.items.push({ text, chunks: [], started: false, done: false, err: null });
    this.kick();
  }
  /** no more sentences; resolves true once everything was spoken, false if it failed or was stopped */
  close(): Promise<boolean> {
    this.closed = true;
    this.kick();
    return this.result;
  }
  stop() {
    if (this.over) return;
    this.ac.abort();
    this.sink.stop();
    this.finish(false);
  }
  private finish(ok: boolean) {
    if (this.over) return;
    this.over = true;
    this.settle(ok);
  }
  private wake(it: Item) {
    const w = it.wake;
    it.wake = undefined;
    w?.();
  }
  private kick() {
    for (const k of [this.cur, this.cur + 1]) {
      const it = this.items[k];
      if (!it || it.started) continue;
      it.started = true;
      ipc.apiStream("/voice/tts/stream", { text: it.text }, (b) => { it.chunks.push(b); this.wake(it); }, this.ac.signal)
        .then(() => { it.done = true; this.wake(it); }, (e) => { it.err = e ?? {}; it.done = true; this.wake(it); });
    }
    if (!this.pumping) void this.pump();
  }
  private async pump() {
    this.pumping = true;
    try {
      while (!this.over) {
        const it = this.items[this.cur];
        if (!it) {
          if (!this.closed) return;
          await this.sink.end();
          this.finish(true);
          return;
        }
        while (it.chunks.length && !this.over) this.forward(this.cur, it.chunks.shift()!);
        if (this.over) return;
        if (it.err) {
          this.error = it.err as { status?: number };
          this.ac.abort();                                // what is already queued still plays
          this.finish(false);
          return;
        }
        if (it.done) {
          this.sink.cut?.();
          this.cur += 1;
          this.kick();
          continue;
        }
        await new Promise<void>((r) => (it.wake = r));
      }
    } finally {
      this.pumping = false;
    }
  }
  private forward(k: number, b: Uint8Array) {
    if (!this.began) {
      this.began = true;
      this.o.onStart?.();
      this.o.onFirstAudioMs?.(Date.now() - this.t0);
    }
    this.o.onChunk?.(k, b);
    this.sink.push(b);
  }
}

let current: SpeechQueue | null = null;

/** Says `text` out loud. False when there is nothing to say, the voice is not set up (one toast) or the stream failed. */
export async function say(text: string, o: { signal?: AbortSignal; onStart?: () => void; onEnd?: () => void; onFirstAudioMs?: (ms: number) => void; sink?: PcmSink } = {}): Promise<boolean> {
  stopSaying();
  const parts = sentences(text);
  if (!parts.length) return false;
  let sink: PcmSink;
  try {
    sink = o.sink ?? sinkForDevice();
  } catch {
    return false;                                       // no audio on this device
  }
  const q = new SpeechQueue(sink, {
    signal: o.signal,
    onStart: o.onStart,
    onFirstAudioMs: (ms) => {
      if (import.meta.env?.DEV) console.log(`voice: first audio ${ms} ms`);
      o.onFirstAudioMs?.(ms);
    },
  });
  current = q;
  parts.forEach((p) => q.add(p));
  const ok = await q.close();
  if (current === q) current = null;
  if (!ok && q.error?.status === 501) toast("His voice is not set up on the server yet.");
  o.onEnd?.();
  return ok;
}

export function stopSaying() {
  current?.stop();
  current = null;
}
