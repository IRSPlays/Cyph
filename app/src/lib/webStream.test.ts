import { afterEach, describe, expect, it, vi } from "vitest";
import { webIpc } from "./webIpc";

const body = (parts: number[][]) => new ReadableStream<Uint8Array>({
  start(c) { parts.forEach((p) => c.enqueue(Uint8Array.from(p))); c.close(); },
});

afterEach(() => vi.unstubAllGlobals());

describe("web apiStream", () => {
  it("hands over each chunk as it arrives", async () => {
    const fetch = vi.fn(async () => new Response(body([[1, 2], [3]]), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const got: number[][] = [];
    await webIpc().apiStream("/voice/tts/stream", { text: "hi" }, (b) => got.push(Array.from(b)));
    expect(got).toEqual([[1, 2], [3]]);
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/voice/tts/stream");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ text: "hi" }));
  });
  it("rejects with status and detail like api does", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "speaking is not set up on the server" }), { status: 501 })));
    await expect(webIpc().apiStream("/voice/tts/stream", { text: "hi" }, () => {})).rejects.toEqual({ status: 501, detail: "speaking is not set up on the server" });
  });
  it("aborting resolves quietly and drops later chunks", async () => {
    const ac = new AbortController();
    let push: ((b: Uint8Array) => void) | null = null;
    const stream = new ReadableStream<Uint8Array>({ start(c) { push = (b) => c.enqueue(b); } });
    vi.stubGlobal("fetch", vi.fn(async (_p: string, init: RequestInit) => {
      init.signal?.addEventListener("abort", () => undefined);
      return new Response(stream, { status: 200 });
    }));
    const got: number[] = [];
    const done = webIpc().apiStream("/voice/tts/stream", { text: "hi" }, (b) => got.push(b.length), ac.signal);
    await new Promise((r) => setTimeout(r, 5));
    push!(new Uint8Array(2));
    await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    let cancelled = false;
    try { push!(new Uint8Array(4)); } catch { cancelled = true; }   // the reader was cancelled: the server sees the listener go
    expect(cancelled).toBe(true);
    await expect(done).resolves.toBeUndefined();
    expect(got).toEqual([2]);
  });
});
