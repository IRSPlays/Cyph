import { expect, it } from "vitest";
import { pcm16 } from "./webMic";

it("sound becomes 16-bit little-endian samples, and loud peaks are clipped instead of wrapping round", () => {
  const b = atob(pcm16(new Float32Array([0, 1, -1, 2, 0.5])));
  const v = new DataView(Uint8Array.from(b, (c) => c.charCodeAt(0)).buffer);
  expect([0, 2, 4, 6, 8].map((i) => v.getInt16(i, true))).toEqual([0, 32767, -32767, 32767, 16384]);
});
