import type { Pic } from "./types";

export const MAX_PICS = 4;
/** Longest side sent, then quality, tried in turn until a picture fits MAX_B64. He does not need more than this. */
const STEPS: [side: number, quality: number][] = [[1600, 0.85], [1400, 0.78], [1200, 0.7], [1000, 0.6], [800, 0.5]];
/** Base64 characters per picture. Four of them plus the text must fit the server's WebSocket frame (8 MiB, run.py);
 *  a bigger frame makes the server close the connection and Cyph never answers. */
export const MAX_B64 = 1_200_000;

const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = () => no(new Error("That file is not a picture I can read."));
    im.src = src;
  });

const readAsDataUrl = (f: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(new Error("Could not read that file."));
    r.readAsDataURL(f);
  });

/** A picked or pasted image, shrunk and re-encoded as JPEG (transparent areas become white). Without `side`/`quality` it
 *  tries the STEPS in turn until the picture fits MAX_B64; with them (the Study board) it makes exactly that one. */
export async function toPic(file: Blob, side?: number, quality?: number): Promise<Pic> {
  if (!file.type.startsWith("image/")) throw new Error("That is not a picture.");
  const im = await load(await readAsDataUrl(file));
  const c = document.createElement("canvas");
  const g = c.getContext("2d");
  if (!g) throw new Error("Could not prepare that picture.");
  const steps: [number, number][] = side !== undefined ? [[side, quality ?? 0.85]] : STEPS;
  let url = "";
  for (const [s, q] of steps) {
    const k = Math.min(1, s / Math.max(im.naturalWidth, im.naturalHeight));
    c.width = Math.max(1, Math.round(im.naturalWidth * k));   // resizing the canvas also clears it
    c.height = Math.max(1, Math.round(im.naturalHeight * k));
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im, 0, 0, c.width, c.height);
    url = c.toDataURL("image/jpeg", q);
    if (url.length - url.indexOf(",") - 1 <= MAX_B64) break;
  }
  const data = url.slice(url.indexOf(",") + 1);
  if (!url.startsWith("data:image/jpeg") || data.length > MAX_B64) throw new Error("That picture is too detailed to send. Try a smaller one.");
  return { mime: "image/jpeg", data, url };
}
