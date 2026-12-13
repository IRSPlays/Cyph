import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ apiStream: vi.fn(), toast: vi.fn() }));
vi.mock("./ipc", () => ({ ipc: { apiStream: h.apiStream } }));
vi.mock("./native", () => ({ native: undefined }));
vi.mock("./toast", () => ({ toast: h.toast }));

import { PcmPlayer, say, stopSaying, type PcmSink } from "./voiceOut";

type On = (b: Uint8Array) => void;
const S1 = "This first sentence is long enough.";
const S2 = "And this second sentence goes on for a good while, long enough to go alone.";
const S3 = "The third sentence also goes on for quite a while, long enough to stand alone.";
const tick = () => new Promise((r) => setTimeout(r, 0));
const fakeSink = () => {
  const got: number[] = [];
  const sink: PcmSink & { got: number[]; stopped: number } = {
    got, stopped: 0,
    push: (b) => void got.push(b[0]),
    end: async () => {},
    stop: () => void (sink.stopped += 1),
  };
  return sink;
};
/** each call to apiStream gets a handle the test drives: emit chunks, then finish or fail */
const driven = () => {
  const calls: { text: string; on: On; signal?: AbortSignal; done: () => void; fail: (e: unknown) => void }[] = [];
  h.apiStream.mockImplementation((_p: string, body: { text: string }, on: On, signal?: AbortSignal) =>
    new Promise<void>((done, fail) => calls.push({ text: body.text, on, signal, done: () => done(), fail })));
  return calls;
};

beforeEach(() => { h.apiStream.mockReset(); h.toast.mockReset(); stopSaying(); });

describe("say", () => {
  it("starts on the first chunk", async () => {
    const log: string[] = [];
    h.apiStream.mockImplementation(async (_p: string, _b: unknown, on: On) => {
      log.push("chunk1"); on(Uint8Array.from([1, 0])); await tick(); await tick();
      log.push("chunk2"); on(Uint8Array.from([2, 0]));
    });
    const sink = fakeSink();
    const ok = await say(S1, { sink, onStart: () => log.push("start") });
    expect(ok).toBe(true);
    expect(log).toEqual(["chunk1", "start", "chunk2"]);
    expect(sink.got).toEqual([1, 2]);
    expect(h.apiStream.mock.calls[0][0]).toBe("/voice/tts/stream");
  });

  it("prefetches the next sentence", async () => {
    const calls = driven();
    const p = say([S1, S2, S3].join(" "), { sink: fakeSink() });
    await tick();
    expect(calls.map((c) => c.text)).toEqual([S1, S2]);       // sentence 2 is already on its way while 1 plays
    calls[0].done();
    await tick(); await tick();
    expect(calls.map((c) => c.text)).toEqual([S1, S2, S3]);   // never more than one ahead
    calls[1].done(); await tick(); calls[2].done();
    expect(await p).toBe(true);
  });

  it("keeps order across sentences", async () => {
    const calls = driven();
    const sink = fakeSink();
    const p = say([S1, S2].join(" "), { sink });
    await tick();
    calls[1].on(Uint8Array.from([20, 0]));                    // sentence 2 arrives first
    calls[0].on(Uint8Array.from([10, 0]));
    await tick();
    calls[0].on(Uint8Array.from([11, 0]));
    calls[0].done();
    await tick(); await tick();
    calls[1].on(Uint8Array.from([21, 0]));
    calls[1].done();
    expect(await p).toBe(true);
    expect(sink.got).toEqual([10, 11, 20, 21]);
  });

  it("keeps text when the stream fails", async () => {
    const calls = driven();
    const sink = fakeSink();
    const p = say([S1, S2].join(" "), { sink });
    await tick();
    calls[0].on(Uint8Array.from([1, 0]));
    calls[1].fail({ status: 502, detail: "could not speak that" });
    await tick();
    calls[0].done();
    await expect(p).resolves.toBe(false);
    expect(sink.got).toEqual([1]);                            // what was already said stands
    expect(sink.stopped).toBe(0);
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("says so once when the voice is not set up", async () => {
    h.apiStream.mockRejectedValue({ status: 501, detail: "speaking is not set up on the server" });
    expect(await say(S1, { sink: fakeSink() })).toBe(false);
    expect(h.toast).toHaveBeenCalledTimes(1);
  });

  it("stopSaying aborts", async () => {
    const calls = driven();
    const sink = fakeSink();
    const p = say(S1, { sink });
    await tick();
    stopSaying();
    expect(calls[0].signal?.aborted).toBe(true);
    expect(sink.stopped).toBe(1);
    expect(await p).toBe(false);
  });

  it("nothing speakable is false without a request", async () => {
    expect(await say("$x^2$ **", { sink: fakeSink() })).toBe(false);
    expect(h.apiStream).not.toHaveBeenCalled();
  });
});

describe("PcmPlayer", () => {
  it("schedules PcmPlayer blocks back to back", () => {
    const starts: number[] = [];
    const ctx = {
      currentTime: 0, destination: {},
      createBuffer: (_c: number, n: number) => ({ duration: n / 24000, getChannelData: () => new Float32Array(n) }),
      createBufferSource: () => ({ buffer: null, connect: () => {}, start: (t: number) => void starts.push(t), stop: () => {}, onended: null }),
      resume: async () => {},
    };
    const p = new PcmPlayer(ctx as unknown as AudioContext);
    p.push(new Uint8Array(4800));                             // 0.1 s each
    p.push(new Uint8Array(4801));                             // an odd byte waits for the next chunk
    p.push(new Uint8Array(4799));
    expect(starts[0]).toBeCloseTo(0.06);
    for (let i = 1; i < starts.length; i++) expect(starts[i]).toBeGreaterThan(starts[i - 1]);
    expect(starts[1]).toBeCloseTo(0.16);                      // no gap
    expect(starts[2]).toBeCloseTo(0.26);
  });
});
