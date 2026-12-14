import { canGrab, resizeTo, textLook } from "../../lib/boardResize";
import { useCallback, useEffect, useRef } from "react";
import { COLORS, simplify } from "../../lib/ink";
import { isEraserEnd, logPen, markPencil, pinchBegan, sawPencil, pinchTransform, shouldIgnoreTouch, touchEndsStroke, type Cam, type FingerPair } from "../../lib/pencil";
import { useStylusGuard } from "./useStylusGuard";
import { pageImage } from "../../lib/resources";
import { useResource } from "../../lib/store";
import type { BoardItem } from "../../lib/types";
import { useIPadPrefs } from "../kit";
import { ink } from "./Ink";

export type BoardTool = "select" | "pen" | "hl" | "erase" | "sticky" | "shape" | "text";

function PdfItemImg({ fileId }: { fileId: string }) {
  const res = useResource(pageImage(fileId));
  if (!res.data) return <div className="bdf-pdfload">Loading page…</div>;
  return <img src={res.data} alt="" draggable={false} />;
}

/** Full-bleed Freeform infinite canvas with Apple Pencil "no-lift" optimization:
 *  - Cached DOMRect (zero layout thrash in pointermove)
 *  - requestAnimationFrame stroke batching + coalesced events
 *  - 2-finger pinch-zoom & pan + 150ms post-pen palm guard + Safari Scribble/callout suppression
 *  - the notebook's palm rejection (once a Pencil is seen, fingers pan), its eraser end, and erasing by sweeping
 *  Changes carry a key per gesture (a drag, an eraser sweep, typing in a note), so one gesture is one undo step. */
export function BoardCanvas({
  items, tool, color, width, pencilOnly, cam, onCam, onUpsert, onDelete, onSelect, selectedId, onPlace,
}: {
  items: BoardItem[];
  tool: BoardTool;
  color: string;
  width: number;
  pencilOnly: boolean;
  cam: Cam;
  onCam: (c: Cam) => void;
  onUpsert: (it: BoardItem, key?: string) => void;
  onDelete: (id: string, key?: string) => void;
  onSelect: (id: string | null) => void;
  selectedId: string | null;
  onPlace?: (kind: "sticky" | "shape" | "text", x: number, y: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastPenUp = useRef(0);
  const penId = useRef<number | null>(null);
  const liveStroke = useRef<{ pts: number[][]; c: string; w: number; k: "pen" | "hl" } | null>(null);
  const dragItem = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number; size?: { w: number; h: number } } | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const prevPair = useRef<FingerPair | null>(null);
  const pinchFrom = useRef<FingerPair | null>(null);           // where two contacts landed; they zoom only once they spread
  const activeType = useRef<string | null>(null);              // what drew the stroke in progress: a palm never drops the Pencil's
  useStylusGuard(wrapRef);
  const camRef = useRef(cam);
  camRef.current = cam;
  const prefs = useIPadPrefs();
  const sawPen = useRef(sawPencil());
  const erasing = useRef<string | null>(null);     // the sweep's undo key while the eraser is down
  const dragKey = useRef("");

  const toWorld = (cx: number, cy: number): [number, number] => {
    const r = rectRef.current ?? (rectRef.current = wrapRef.current!.getBoundingClientRect());
    const c = camRef.current;
    return [Math.round(((cx - r.left - c.x) / c.scale) * 10) / 10, Math.round(((cy - r.top - c.y) / c.scale) * 10) / 10];
  };

  const drawStrokes = useCallback(() => {
    const cv = cvRef.current;
    if (!cv) return;
    const dpr = globalThis.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(cam.x, cam.y);
    ctx.scale(cam.scale, cam.scale);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const paintOne = (pts: number[][], c: string, lw: number, hl: boolean) => {
      if (!pts.length) return;
      ctx.globalAlpha = hl ? 0.3 : 1;
      ctx.strokeStyle = ctx.fillStyle = ink(c);
      ctx.lineWidth = lw;
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0][0], pts[0][1], lw / 2, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]);
      ctx.stroke();
    };

    for (const it of items) {
      if (it.kind !== "stroke") continue;
      const pts = (it.data?.pts as number[][] | undefined) ?? [];
      const abs = pts.map((p) => [it.x + p[0], it.y + p[1]]);
      paintOne(abs, String(it.data?.c || COLORS[0]), Number(it.data?.w || 3), it.data?.k === "hl");
    }
    if (liveStroke.current) {
      const l = liveStroke.current;
      paintOne(l.pts, l.c, l.w, l.k === "hl");
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }, [items, cam]);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      drawStrokes();
    });
  }, [drawStrokes]);

  useEffect(() => { drawStrokes(); }, [drawStrokes]);
  useEffect(() => {
    const inv = () => { rectRef.current = null; drawStrokes(); };
    addEventListener("resize", inv);
    return () => {
      removeEventListener("resize", inv);
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, [drawStrokes]);

  const pairOf = (): FingerPair | null => {
    const vals = [...touches.current.values()];
    if (vals.length < 2) return null;
    return { x1: vals[0].x, y1: vals[0].y, x2: vals[1].x, y2: vals[1].y };
  };

  const hitAt = (wx: number, wy: number) => items.find((it) => {
    if (it.kind === "stroke") {
      const pts = (it.data?.pts as number[][] | undefined) ?? [];
      return pts.some((p) => Math.hypot(it.x + p[0] - wx, it.y + p[1] - wy) < 20 / camRef.current.scale);
    }
    return wx >= it.x && wx <= it.x + it.w && wy >= it.y && wy <= it.y + it.h;
  });
  const gone = useRef(new Set<string>());
  const eraseAt = (cx: number, cy: number) => {
    const [wx, wy] = toWorld(cx, cy);
    const hit = hitAt(wx, wy);
    if (hit && !gone.current.has(hit.id)) { gone.current.add(hit.id); onDelete(hit.id, erasing.current ?? undefined); }
  };

  const down = (e: React.PointerEvent) => {
    rectRef.current = wrapRef.current?.getBoundingClientRect() ?? null;
    if (e.pointerType === "pen") { sawPen.current = true; markPencil(); }
    if (e.pointerType === "touch") {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size >= 2) {
        if (penId.current != null && !touchEndsStroke(activeType.current)) return;   // a palm while the Pencil writes: ignored
        if (penId.current != null) logPen({ kind: "drop", type: "touch", note: "second finger: finger stroke dropped" });
        liveStroke.current = null;
        erasing.current = null;
        dragItem.current = null;
        penId.current = null;
        activeType.current = null;
        pinchFrom.current = pairOf();
        prevPair.current = null;
        return;
      }
      const palm = pencilOnly || (sawPen.current && prefs.palm);
      if (shouldIgnoreTouch(lastPenUp.current, performance.now(), "touch", palm)) {
        // a finger pans instead of drawing (Pencil only, or palm rejection once a Pencil has been seen)
        if (palm && penId.current == null) {
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          penId.current = e.pointerId;
          activeType.current = "touch";
          dragItem.current = { id: "__pan__", startX: e.clientX, startY: e.clientY, origX: camRef.current.x, origY: camRef.current.y };
        }
        return;
      }
    }
    if (penId.current != null) {
      if (e.pointerType !== "pen" || activeType.current === "pen") return;
      liveStroke.current = null; erasing.current = null; dragItem.current = null;     // the Pencil beats a finger's pan or stroke
    }
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    penId.current = e.pointerId;
    activeType.current = e.pointerType;
    const [wx, wy] = toWorld(e.clientX, e.clientY);

    if ((tool === "sticky" || tool === "shape" || tool === "text") && !isEraserEnd(e)) {
      onPlace?.(tool, wx, wy);
      penId.current = null;
      return;
    }
    if (tool === "erase" || isEraserEnd(e)) {
      erasing.current = "erase:" + e.pointerId + ":" + Math.round(e.timeStamp);
      gone.current = new Set();
      eraseAt(e.clientX, e.clientY);
      return;
    }
    if (tool === "select") {
      onSelect(null);
      return;
    }
    const hl = tool === "hl";
    liveStroke.current = {
      pts: [[wx, wy]],
      c: color,
      w: hl ? width * 6 : e.pointerType === "pen" ? width * (0.55 + (e.pressure || 0.5)) : width,
      k: hl ? "hl" : "pen",
    };
    scheduleDraw();
  };

  const move = (e: React.PointerEvent) => {
    if (e.pointerType === "touch" && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size >= 2 && pinchFrom.current) {
        const cur = pairOf();
        if (cur && !prevPair.current && pinchBegan(pinchFrom.current, cur)) prevPair.current = cur;   // a resting palm never zooms
        else if (cur && prevPair.current) {
          onCam(pinchTransform(prevPair.current, cur, camRef.current));
          prevPair.current = cur;
        }
        return;
      }
    }
    if (e.pointerId !== penId.current) return;
    if (dragItem.current?.id === "__pan__") {
      const d = dragItem.current;
      onCam({ ...camRef.current, x: d.origX + (e.clientX - d.startX), y: d.origY + (e.clientY - d.startY) });
      return;
    }
    if (erasing.current) {
      const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const ev of (evs.length ? evs : [e.nativeEvent])) eraseAt(ev.clientX, ev.clientY);
      return;
    }
    if (dragItem.current) {
      const d = dragItem.current;
      const it = items.find((x) => x.id === d.id);
      if (it) {
        const dx = (e.clientX - d.startX) / camRef.current.scale;
        const dy = (e.clientY - d.startY) / camRef.current.scale;
        onUpsert(d.size ? resizeTo(it, d.size.w, d.size.h, dx, dy) : { ...it, x: Math.round(d.origX + dx), y: Math.round(d.origY + dy) }, dragKey.current);
      }
      return;
    }
    const l = liveStroke.current;
    if (!l) return;
    const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const ev of (evs.length ? evs : [e.nativeEvent])) {
      l.pts.push(toWorld(ev.clientX, ev.clientY));
    }
    scheduleDraw();
  };

  const grabs = (e: React.PointerEvent) => canGrab({ pointerType: e.pointerType, pencilOnly, sawPen: sawPen.current, palm: prefs.palm,
                                                    busy: penId.current !== null && penId.current !== e.pointerId });

  const up = (e: React.PointerEvent) => {
    if (e.pointerType === "pen") lastPenUp.current = performance.now();
    if (e.pointerType === "touch") {
      touches.current.delete(e.pointerId);
      if (touches.current.size < 2) { prevPair.current = null; pinchFrom.current = null; }
    }
    if (e.type === "pointercancel") logPen({ kind: "cancel", type: e.pointerType, note: e.pointerId === penId.current ? "board: stroke cut short by Safari" : "board: other pointer" });
    if (e.pointerId !== penId.current) return;
    penId.current = null;
    activeType.current = null;
    if (erasing.current) { erasing.current = null; return; }
    if (dragItem.current) {
      dragItem.current = null;
      return;
    }
    const l = liveStroke.current;
    liveStroke.current = null;
    if (!l || !l.pts.length) return;
    const simp = simplify(l.pts);
    const xs = simp.map((p) => p[0]);
    const ys = simp.map((p) => p[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const rel = simp.map((p) => [Math.round((p[0] - minX) * 10) / 10, Math.round((p[1] - minY) * 10) / 10]);
    const item: BoardItem = {
      id: "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      kind: "stroke",
      x: minX,
      y: minY,
      w: Math.max(8, Math.max(...xs) - minX),
      h: Math.max(8, Math.max(...ys) - minY),
      data: { pts: rel, c: l.c, w: l.w, k: l.k },
    };
    onUpsert(item);
  };

  return (
    <div
      ref={wrapRef}
      className="bdf-stage"
      style={{ backgroundPosition: `${cam.x}px ${cam.y}px`, backgroundSize: `${24 * cam.scale}px ${24 * cam.scale}px` }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="bdf-world" style={{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.scale})` }}>
        {items.filter((it) => it.kind !== "stroke").map((it) => (
          <div
            key={it.id}
            className={"bdf-item bdf-k-" + it.kind + (selectedId === it.id ? " sel" : "")}
            style={{
              left: it.x, top: it.y, width: it.w || undefined, height: it.h || undefined,
              ...(it.kind === "sticky" && it.data?.color ? { background: String(it.data.color) } : {}),
            }}
            onPointerDown={(e) => {
              if (tool !== "select" && tool !== "erase" && !isEraserEnd(e)) return;
              if (!grabs(e)) return;                                       // a palm on a note is not a drag
              e.stopPropagation();
              if (tool === "erase" || isEraserEnd(e)) { onDelete(it.id); return; }
              onSelect(it.id);
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              penId.current = e.pointerId;
              dragItem.current = { id: it.id, startX: e.clientX, startY: e.clientY, origX: it.x, origY: it.y };
              dragKey.current = "move:" + it.id + ":" + Math.round(e.timeStamp);
            }}
          >
            {(it.kind === "pdf_page" || it.kind === "image") && !!it.data?.file_id && <PdfItemImg fileId={String(it.data.file_id)} />}
            {it.kind === "sticky" && (
              <textarea
                value={String(it.data?.text ?? "")}
                placeholder="Sticky note…"
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => onUpsert({ ...it, data: { ...it.data, text: e.target.value } }, "type:" + it.id)}
              />
            )}
            {it.kind === "text" && (() => {
              const look = textLook(it.data);
              return (
                <textarea
                  className={look.doc ? "doc" : undefined}
                  style={look.doc ? { fontSize: look.fontSize, fontWeight: look.fontWeight } : undefined}
                  value={String(it.data?.text ?? "")}
                  placeholder="Type text…"
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const grow = Math.max(it.h || 0, e.target.scrollHeight);       // the box grows as he types, like Freeform
                    onUpsert({ ...it, h: grow, data: { ...it.data, text: e.target.value } }, "type:" + it.id);
                  }}
                />
              );
            })()}
            {it.kind === "shape" && <div className="bdf-shape">{String(it.data?.text ?? "")}</div>}
            {it.kind === "link" && <span className="bdf-link">{String(it.data?.title ?? it.data?.url ?? "Link")}</span>}
            {selectedId === it.id && it.kind !== "connector" && it.kind !== "link" && (
              <i
                className="bdf-size"
                aria-label="Resize"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (!grabs(e)) return;                                     // same palm rule as dragging
                  (e.currentTarget as Element).setPointerCapture(e.pointerId);
                  penId.current = e.pointerId;
                  dragItem.current = { id: it.id, startX: e.clientX, startY: e.clientY, origX: it.x, origY: it.y, size: { w: it.w || 200, h: it.h || 120 } };
                  dragKey.current = "size:" + it.id + ":" + Math.round(e.timeStamp);
                }}
              />
            )}
          </div>
        ))}
      </div>
      <canvas ref={cvRef} className="bdf-ink" aria-label="Freeform board canvas" />
    </div>
  );
}
