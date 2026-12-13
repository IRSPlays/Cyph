import "./study3.css";
import { useEffect, useRef } from "react";
import { paint } from "../ipad/study/Ink";
import { PAGE_H, PAGE_W } from "../lib/ink";
import type { InkStroke } from "../lib/types";

/** Ruled lines, in page units, so ink written on one device sits on the same rules everywhere; the red margin line too. */
export const RULE = 68;
export const MARGIN_X = 64;
const NONE = new Set<number>();

/** A notebook page, read only: the paper (CSS, so it stays sharp at any size) and the ink drawn at `PAGE_W × PAGE_H`
 *  scaled to `width` CSS pixels. `paper` is cream inside the dark PC frame, white on the iPad's light notebook. */
export function PageCanvas({ strokes, background, width, paper = "cream" }: {
  strokes: InkStroke[]; background: string; width: number; paper?: "cream" | "white";
}) {
  const cv = useRef<HTMLCanvasElement>(null);
  const height = Math.round((width * PAGE_H) / PAGE_W);

  useEffect(() => {
    const c = cv.current;
    if (!c || width <= 0) return;
    const k = (width / PAGE_W) * (globalThis.devicePixelRatio || 1);
    c.width = Math.round(PAGE_W * k);
    c.height = Math.round(PAGE_H * k);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    paint(ctx, PAGE_W, PAGE_H, strokes, NONE);
  }, [strokes, width]);

  const bg = ["lined", "grid", "dots", "blank"].includes(background) ? background : "lined";
  return (
    <div className={`s3-page s3-paper-${paper} s3-bg-${bg}`} style={{ width, height, "--rule": `${(RULE / PAGE_H) * 100}%`, "--margin": `${(MARGIN_X / PAGE_W) * 100}%` } as React.CSSProperties}>
      <canvas ref={cv} aria-hidden="true" />
    </div>
  );
}
