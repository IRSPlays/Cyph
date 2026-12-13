import { describe, expect, it } from "vitest";
import { PcmChunker, RATE, sentences, toFloat32, wavB64 } from "./pcm";

describe("pcm", () => {
  it("writes a valid wav header", () => {
    const b = atob(wavB64(new Uint8Array(4)));
    expect(b.slice(0, 4)).toBe("RIFF");
    expect(b.slice(8, 12)).toBe("WAVE");
    expect(b.length).toBe(48);
    expect(b.charCodeAt(24) | (b.charCodeAt(25) << 8)).toBe(RATE & 0xffff);
    expect(b.charCodeAt(40)).toBe(4);                       // data size
  });
  it("carries an odd byte", () => {
    const c = new PcmChunker(0);
    expect(c.push(new Uint8Array(3))[0].length).toBe(2);
    expect(c.push(new Uint8Array(1))[0].length).toBe(2);
  });
  it("keeps sample order across an odd split", () => {
    const c = new PcmChunker(0);
    const a = c.push(Uint8Array.from([1, 2, 3]));
    const b = c.push(Uint8Array.from([4, 5, 6, 7]));
    expect([...a[0], ...b[0]]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(Array.from(c.flush() ?? [])).toEqual([]);         // a lone half-sample is dropped, never played
  });
  it("groups to at least minMs", () => {
    const c = new PcmChunker(250);
    expect(c.push(new Uint8Array(4800))).toEqual([]);
    expect(c.push(new Uint8Array(7200))[0].length).toBe(12000);
  });
  it("flushes the short tail", () => {
    const c = new PcmChunker(250);
    c.push(new Uint8Array(100));
    expect(c.flush()?.length).toBe(100);
    expect(c.flush()).toBeNull();
  });
  it("converts samples", () => {
    expect(Array.from(toFloat32(new Uint8Array([0x00, 0x80, 0xff, 0x7f])))).toEqual([-1, 32767 / 32768]);
  });
  it("splits sentences like the phone did", () => {
    expect(sentences("Hi. This is a much longer second sentence that goes on.")).toEqual(["Hi. This is a much longer second sentence that goes on."]);
    const long = "The first sentence is long enough here. " + "Then a second one that is also quite long, long enough to go alone. And a third.";
    expect(sentences(long)).toEqual([
      "The first sentence is long enough here.",
      "Then a second one that is also quite long, long enough to go alone. And a third.",
    ]);
  });
  it("drops maths, markdown and mood tags", () => {
    expect(sentences("[happy] So **x** is $x^2$ here, fine.")).toEqual(["So x is here, fine."]);
    expect(sentences("$$ $$ **")).toEqual([]);
  });
});
