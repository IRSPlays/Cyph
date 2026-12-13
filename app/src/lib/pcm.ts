/** Raw speech audio as the server streams it: signed 16-bit little-endian, mono, 24 kHz. Helpers to group it, wrap it as
 *  a WAV for the phone's player, turn it into WebAudio samples, and the rule for cutting an answer into sentences. */
export const RATE = 24000;

/** base64 of a 44-byte WAV header plus `pcm` */
export function wavB64(pcm: Uint8Array, rate = RATE): string {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const str = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  str(0, "RIFF"); v.setUint32(4, 36 + pcm.length, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  let bin = "";
  for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Groups streamed bytes into whole-sample blocks of at least `minMs`; an odd trailing byte waits for the next push. */
export class PcmChunker {
  private buf = new Uint8Array(0);
  private readonly min: number;
  constructor(minMs: number) {
    this.min = Math.max(2, Math.round((RATE * 2 * minMs) / 1000 / 2) * 2);
  }
  push(b: Uint8Array): Uint8Array[] {
    const n = new Uint8Array(this.buf.length + b.length);
    n.set(this.buf);
    n.set(b, this.buf.length);
    const even = n.length - (n.length % 2);
    if (even < this.min) { this.buf = n; return []; }
    this.buf = n.slice(even);
    return [n.slice(0, even)];
  }
  /** what is left (whole samples only), or null */
  flush(): Uint8Array | null {
    const even = this.buf.length - (this.buf.length % 2);
    const out = even ? this.buf.slice(0, even) : null;
    this.buf = new Uint8Array(0);
    return out;
  }
}

export function toFloat32(pcm: Uint8Array): Float32Array {
  const n = pcm.length >> 1;
  const v = new DataView(pcm.buffer, pcm.byteOffset, n * 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = v.getInt16(i * 2, true) / 32768;
  return out;
}

const SENT = /[.!?…]+["')\]]*(?=\s|$)/g;

/** What a voice should read, cut into sentences: the first goes out early (>= firstMin chars) so he starts talking
 *  quickly, later ones are at least nextMin; a short tail joins the sentence before it. Maths, markdown and mood tags go. */
export function sentences(text: string, firstMin = 20, nextMin = 60): string[] {
  const body = (text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$+[^$]*\$+/g, " ")
    .replace(/\[[A-Za-z ]{2,16}\]/g, " ")
    .replace(/[*_#~|`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const out: string[] = [];
  let from = 0;
  while (from < body.length) {
    const min = out.length === 0 ? firstMin : nextMin;
    SENT.lastIndex = from;
    let end = body.length;
    for (let m = SENT.exec(body); m; m = SENT.exec(body)) {
      const e = m.index + m[0].length;
      if (e - from >= min) { end = e; break; }
    }
    const part = body.slice(from, end).trim();
    if (part) {
      if (out.length && end === body.length && part.length < firstMin) out[out.length - 1] += " " + part;
      else out.push(part);
    }
    from = end;
  }
  return out.filter((s) => /\w/.test(s));
}
