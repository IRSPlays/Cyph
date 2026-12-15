/** The microphone in the browser (the iPad): records until stopped and gives 16 kHz mono 16-bit sound as base64, which is
 *  what the server's hearing takes. The microphone is open only while recording. */
const RATE = 16000;

export const canRecord = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined" && typeof OfflineAudioContext !== "undefined";

export function pcm16(f: Float32Array): string {
  const v = new DataView(new ArrayBuffer(f.length * 2));
  for (let i = 0; i < f.length; i++) v.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, f[i])) * 32767), true);
  const u = new Uint8Array(v.buffer);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface Recording { stop: () => Promise<string>; cancel: () => void }

export async function record(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const off = () => stream.getTracks().forEach((t) => t.stop());
  try {
    const rec = new MediaRecorder(stream), got: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) got.push(e.data); };
    const ended = new Promise<void>((ok) => { rec.onstop = () => { off(); ok(); }; });
    rec.start();
    const end = () => { if (rec.state !== "inactive") rec.stop(); };
    return {
      cancel: end,
      stop: async () => {
        end();
        await ended;
        if (!got.length) return "";
        const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await new Blob(got, { type: rec.mimeType }).arrayBuffer());
        if (sound.duration < 0.25) return "";
        const ctx = new OfflineAudioContext(1, Math.ceil(sound.duration * RATE), RATE), src = ctx.createBufferSource();
        src.buffer = sound;
        src.connect(ctx.destination);
        src.start();
        return pcm16((await ctx.startRendering()).getChannelData(0));
      },
    };
  } catch (e) { off(); throw e; }
}
