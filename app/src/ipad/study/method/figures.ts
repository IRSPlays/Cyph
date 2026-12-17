/** The figures beside a method lesson. Code draws every one from numbers the server has already checked (method_figs.py); Ember
 *  only chose what goes in them. Each piece the pen can point at is a <g class="fp" data-part="id">, hidden until a "show". */
import type { MethodFigure } from "./model";

const NS = "http://www.w3.org/2000/svg";
const C = { ink: "#e6efd8", dim: "#93a284", am: "#d9984a", co: "#f08a73", sk: "#86c7e3", ne: "#5dff7a", ln: "#3a4a2b", ln2: "#2c3820", pn: "#192014" };
const SERIES = [C.am, C.sk, C.co];
type Attrs = Record<string, string | number>;
type F = MethodFigure & Record<string, any>;     // eslint-disable-line @typescript-eslint/no-explicit-any

/** A figure is built as plain nodes (tested in node, no page needed) and put on the page by mount(). */
export class V {
  attrs: Record<string, string> = {};
  kids: V[] = [];
  text?: string;
  constructor(public tag: string) {}
  setAttribute(k: string, v: string | number) { this.attrs[k] = String(v); }
  getAttribute(k: string): string | null { return this.attrs[k] ?? null; }
  appendChild(v: V) { this.kids.push(v); return v; }
  get classList() {
    const list = () => (this.attrs.class ?? "").split(/\s+/).filter(Boolean);
    return { add: (...c: string[]) => { this.attrs.class = [...new Set([...list(), ...c])].join(" "); }, contains: (c: string) => list().includes(c) };
  }
  /** Only what the player needs: [data-part="id"]. */
  querySelector(sel: string): V | null {
    const m = /^\[data-part="(.*)"\]$/.exec(sel);
    if (!m) return null;
    for (const k of this.kids) { if (k.attrs["data-part"] === m[1]) return k; const deep = k.querySelector(sel); if (deep) return deep; }
    return null;
  }
  querySelectorAll(sel: string): V[] {
    const out: V[] = [], m = /^\[data-part\]$/.test(sel);
    const walk = (v: V) => { for (const k of v.kids) { if (m && k.attrs["data-part"] != null) out.push(k); walk(k); } };
    walk(this);
    return out;
  }
}

function el(tag: string, at: Attrs, parent: V, text?: string): V {
  const e = new V(tag);
  for (const k in at) e.setAttribute(k, at[k]);
  if (text != null) e.text = text;
  parent.appendChild(e);
  return e;
}
const part = (g: V, id: string, at: Attrs = {}) => el("g", { class: "fp", "data-part": id, ...at }, g);
const hand = (size = 24, fill: string = C.am): Attrs => ({ fill, "font-family": "Caveat, cursive", "font-weight": 700, "font-size": size });
const mono = (size = 17, fill: string = C.ink): Attrs => ({ fill, "font-family": "DM Mono, monospace", "font-size": size });
const serif = (size = 34, fill: string = C.ink): Attrs => ({ fill, "font-family": "Instrument Serif, serif", "font-style": "italic", "font-size": size });
const fmt = (x: number) => String(Math.round(x * 1000) / 1000).replace("-", "−");
function arrowHead(g: V, x: number, y: number, ang: number, colour: string, s = 12) {
  const a = ang + Math.PI * 0.85, b = ang - Math.PI * 0.85;
  el("path", { d: `M${x} ${y} L${x + Math.cos(a) * s} ${y + Math.sin(a) * s} L${x + Math.cos(b) * s} ${y + Math.sin(b) * s} Z`, fill: colour }, g);
}
function arrow(g: V, x0: number, y0: number, x1: number, y1: number, colour: string, width = 2.5, both = false) {
  el("line", { x1: x0, y1: y0, x2: x1, y2: y1, stroke: colour, "stroke-width": width, "stroke-linecap": "round" }, g);
  arrowHead(g, x1, y1, Math.atan2(y1 - y0, x1 - x0), colour);
  if (both) arrowHead(g, x0, y0, Math.atan2(y0 - y1, x0 - x1), colour);
}
function wrapText(g: V, text: string, x: number, y: number, width: number, at: Attrs, lh = 24): number {
  const size = Number(at["font-size"] ?? 17), per = Math.max(8, Math.floor(width / (size * 0.56)));
  const words = String(text).split(/\s+/), lines: string[] = [];
  let cur = "";
  for (const w of words) { if ((cur + " " + w).trim().length > per && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim(); }
  if (cur) lines.push(cur);
  lines.forEach((l, i) => el("text", { x, y: y + i * lh, ...at }, g, l));
  return lines.length * lh;
}

/* ------------------------------------------------------------------------------------------------ maths */

function graph(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const [x0, x1] = f.x as number[], [y0, y1] = f.y as number[];
  const X = (x: number) => 50 + ((x - x0) / (x1 - x0)) * 480, Y = (y: number) => 400 - ((y - y0) / (y1 - y0)) * 370;
  const ax = el("g", {}, g);
  if (y0 <= 0 && y1 >= 0) el("line", { x1: 50, x2: 530, y1: Y(0), y2: Y(0), stroke: C.ln, "stroke-width": 2 }, ax);
  if (x0 <= 0 && x1 >= 0) el("line", { x1: X(0), x2: X(0), y1: 30, y2: 400, stroke: C.ln, "stroke-width": 2 }, ax);
  el("text", { x: 50, y: 425, ...mono(13, C.dim) }, ax, fmt(x0) + (f.unit === "deg" ? "°" : ""));
  el("text", { x: 530, y: 425, "text-anchor": "end", ...mono(13, C.dim) }, ax, fmt(x1) + (f.unit === "deg" ? "°" : ""));
  (f.fns as { id: string; label: string; points: number[][] }[]).forEach((fn, i) => {
    const p = part(g, fn.id);
    let d = "", pen = false;
    for (const [x, y] of fn.points) {
      if (!Number.isFinite(y) || y < y0 - (y1 - y0) || y > y1 + (y1 - y0)) { pen = false; continue; }
      d += (pen ? "L" : "M") + X(x).toFixed(1) + " " + Y(y).toFixed(1); pen = true;
    }
    el("path", { d, fill: "none", stroke: SERIES[i % 3], "stroke-width": 3, "stroke-linecap": "round" }, p);
    if (fn.label) el("text", { x: 520, y: 50 + i * 26, "text-anchor": "end", ...hand(22, SERIES[i % 3]) }, p, fn.label);
  });
  for (const ft of f.features as Record<string, any>[]) {     // eslint-disable-line @typescript-eslint/no-explicit-any
    const p = part(g, ft.id);
    if (ft.type === "point") {
      el("circle", { cx: X(ft.x), cy: Y(ft.y), r: 6, fill: C.ne }, p);
      el("text", { x: X(ft.x) + 9, y: Y(ft.y) - 10, ...hand(22, C.ne) }, p, ft.label || `(${fmt(ft.x)}, ${fmt(ft.y)})`);
    } else if (ft.type === "midline" || ft.type === "hline") {
      el("line", { x1: 50, x2: 530, y1: Y(ft.y), y2: Y(ft.y), stroke: C.sk, "stroke-width": 2, "stroke-dasharray": "8 7" }, p);
      el("text", { x: 56, y: Y(ft.y) - 8, ...hand(22, C.sk) }, p, ft.label || `y = ${fmt(ft.y)}`);
    } else if (ft.type === "vline") {
      el("line", { x1: X(ft.x), x2: X(ft.x), y1: 30, y2: 400, stroke: C.sk, "stroke-width": 2, "stroke-dasharray": "8 7" }, p);
      el("text", { x: X(ft.x) + 6, y: 46, ...hand(22, C.sk) }, p, ft.label || `x = ${fmt(ft.x)}`);
    } else if (ft.type === "bracket") {
      const a = Y(ft.y1), b = Y(ft.y2), x = X(ft.x);
      arrow(p, x, a, x, b, C.co, 2.5, true);
      el("text", { x: x + 10, y: (a + b) / 2 + 7, ...hand(24, C.co) }, p, ft.label || fmt(Math.abs(ft.y2 - ft.y1)));
    }
  }
}

function cross(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const L = 120, R = 270, Y = [110, 250], T = { ...serif(40), "text-anchor": "middle" };
  const split = part(g, "split");
  (f.left as string[]).forEach((t, i) => el("text", { ...T, x: L, y: Y[i] + 14, fill: C.am }, split, t));
  (f.right as string[]).forEach((t, i) => el("text", { ...T, x: R, y: Y[i] + 14, fill: C.co }, split, t));
  const cr = part(g, "cross");
  el("line", { x1: L + 36, y1: Y[0] + 4, x2: R - 36, y2: Y[1] - 8, stroke: C.sk, "stroke-width": 2.5 }, cr);
  el("line", { x1: L + 36, y1: Y[1] - 8, x2: R - 36, y2: Y[0] + 4, stroke: C.sk, "stroke-width": 2.5 }, cr);
  (f.products as string[]).forEach((t, i) => el("text", { x: 320, y: Y[i] + 8, ...hand(25, C.sk) }, cr, t));
  el("line", { x1: 320, x2: 540, y1: 300, y2: 300, stroke: C.ln, "stroke-width": 1.5 }, cr);
  el("text", { x: 320, y: 338, ...hand(27, C.ne) }, cr, f.sum);
  el("text", { x: 280, y: 410, "text-anchor": "middle", ...serif(36, C.ne) }, part(g, "factors"), f.factors);
}

function numberline(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 260");
  const lo = f.min as number, hi = f.max as number, X = (x: number) => 40 + ((x - lo) / (hi - lo)) * 480, y = 170;
  const base = el("g", {}, g);
  el("line", { x1: 30, x2: 530, y1: y, y2: y, stroke: C.dim, "stroke-width": 2 }, base);
  const step = hi - lo <= 20 ? 1 : Math.ceil((hi - lo) / 10);
  for (let t = Math.ceil(lo); t <= hi; t += step) {
    el("line", { x1: X(t), x2: X(t), y1: y - 7, y2: y + 7, stroke: C.dim, "stroke-width": 2 }, base);
    el("text", { x: X(t), y: y + 30, "text-anchor": "middle", ...mono(14, C.dim) }, base, fmt(t));
  }
  const open = new Set<number>();
  (f.ranges as Record<string, any>[]).forEach((r, i) => {     // eslint-disable-line @typescript-eslint/no-explicit-any
    const p = part(g, r.id), ry = y - 46 - i * 22, col = SERIES[i % 3];
    el("line", { x1: X(r.from), x2: X(r.to), y1: ry, y2: ry, stroke: col, "stroke-width": 4, "stroke-linecap": "round" }, p);
    if (r.arrow_from) arrowHead(p, X(r.from) - 4, ry, Math.PI, col, 14);
    if (r.arrow_to) arrowHead(p, X(r.to) + 4, ry, 0, col, 14);
    for (const [x, o, arr] of [[r.from, r.open_from, r.arrow_from], [r.to, r.open_to, r.arrow_to]] as [number, boolean, boolean][]) {
      if (arr) continue;
      el("line", { x1: X(x), x2: X(x), y1: ry, y2: y, stroke: col, "stroke-width": 1.5, "stroke-dasharray": "4 4" }, p);
      el("circle", { cx: X(x), cy: ry, r: 7, fill: o ? C.pn : col, stroke: col, "stroke-width": 2.5 }, p);
      if (o) open.add(x);
    }
  });
  for (const m of f.marks as { id: string; x: number; label: string }[]) {
    const p = part(g, m.id);
    el("circle", { cx: X(m.x), cy: y, r: 8, fill: open.has(m.x) ? C.pn : C.ne, stroke: C.ne, "stroke-width": 2.5 }, p);
    el("text", { x: X(m.x), y: y + 58, "text-anchor": "middle", ...hand(26, C.ne) }, p, m.label);
  }
}

function triangle(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const vs = f.vertices as string[], right = f.right as string | null;
  const spots: [number, number][] = [[90, 370], [470, 370], [280, 70]];
  const order = right ? [vs.find((v) => v !== right)!, right, vs.filter((v) => v !== right)[1]] : vs;
  if (right) { spots[1] = [110, 370]; spots[0] = [470, 370]; spots[2] = [110, 70]; }
  const at: Record<string, [number, number]> = {};
  order.forEach((v, i) => (at[v] = spots[i]));
  el("path", { d: `M${vs.map((v) => at[v].join(" ")).join(" L")} Z`, fill: "none", stroke: C.dim, "stroke-width": 2.5 }, g);
  const cx = (spots[0][0] + spots[1][0] + spots[2][0]) / 3, cy = (spots[0][1] + spots[1][1] + spots[2][1]) / 3;
  for (const v of vs) {
    const p = part(g, v), [x, y] = at[v], dx = x - cx, dy = y - cy, n = Math.hypot(dx, dy) || 1;
    el("text", { x: x + (dx / n) * 26, y: y + (dy / n) * 26 + 9, "text-anchor": "middle", ...serif(30) }, p, v);
    if (v === right) el("path", { d: `M${x} ${y - 24} L${x + 24} ${y - 24} L${x + 24} ${y}`, fill: "none", stroke: C.am, "stroke-width": 2 }, p);
    else if (f.angles?.[v] != null) el("text", { x: x - (dx / n) * 52, y: y - (dy / n) * 52 + 8, "text-anchor": "middle", ...hand(24) }, p, fmt(f.angles[v]) + "°");
  }
  for (const [s, label] of Object.entries(f.sides as Record<string, string>)) {
    const [a, b] = [at[s[0]], at[s[1]]];
    if (!a || !b) { part(g, s); continue; }
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = mx - cx, dy = my - cy, n = Math.hypot(dx, dy) || 1;
    const p = part(g, s);
    el("line", { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: C.sk, "stroke-width": 4 }, p);
    el("text", { x: mx + (dx / n) * 30, y: my + (dy / n) * 30 + 8, "text-anchor": "middle", ...hand(26, C.sk) }, p, label);
  }
}

function table(g: V, f: F) {
  const head = f.head as string[], rows = f.rows as string[][], cols = Math.max(head.length, ...rows.map((r) => r.length), 1);
  const w = 520 / cols, rh = 46, top = head.length ? 56 : 10, h = top + rows.length * rh + 10;
  g.setAttribute("viewBox", `0 0 560 ${Math.max(200, h)}`);
  const base = el("g", {}, g);
  head.forEach((t, c) => el("text", { x: 20 + c * w + 10, y: 38, ...mono(14, C.dim) }, base, t));
  if (head.length) el("line", { x1: 20, x2: 540, y1: 52, y2: 52, stroke: C.ln, "stroke-width": 1.5 }, base);
  rows.forEach((r, i) => {
    const p = part(g, `row${i + 1}`), y = top + i * rh;
    el("rect", { x: 20, y: y + 2, width: 520, height: rh - 4, rx: 8, fill: C.pn }, p);
    r.forEach((t, c) => el("text", { x: 20 + c * w + 10, y: y + 30, ...mono(17) }, p, t));
  });
  for (const hl of f.highlight as { id: string; row: number; col: number }[]) {
    const p = part(g, hl.id), y = top + hl.row * rh;
    el("rect", { x: 20 + hl.col * w + 2, y: y + 4, width: w - 4, height: rh - 8, rx: 8, fill: "none", stroke: C.ne, "stroke-width": 2.5 }, p);
  }
}

function tree(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  type B = { label: string; p: string };
  const stages = f.stages as B[][][], cols = stages.length, colW = 300 / cols;
  let parents: [number, number][] = [[24, 220]];
  stages.forEach((groups, s) => {
    const p = part(g, `stage${s + 1}`), leaves = groups.reduce((n, gr) => n + gr.length, 0), next: [number, number][] = [];
    let k = 0;
    groups.forEach((gr, gi) => {
      const [px, py] = parents[Math.min(gi, parents.length - 1)];
      for (const b of gr) {
        const x = 24 + (s + 1) * colW, y = 20 + ((k + 0.5) / leaves) * 400;
        el("line", { x1: px + 12, y1: py, x2: x - 12, y2: y, stroke: C.dim, "stroke-width": 2 }, p);
        el("text", { x: (px + x) / 2, y: (py + y) / 2 - 8, "text-anchor": "middle", ...hand(22) }, p, b.p);
        el("text", { x, y: y + 7, "text-anchor": "middle", ...serif(24) }, p, b.label);
        next.push([x + 8, y]); k++;
      }
    });
    parents = next;
  });
  const out = part(g, "outcomes"), outs = (f.outcomes ?? []) as { path: string; p: string }[];
  outs.forEach((o, i) => el("text", { x: 360, y: 20 + ((i + 0.5) / Math.max(1, outs.length)) * 400 + 6, ...mono(16, C.ne) }, out, `${o.path}: ${o.p}`));
}

/* ------------------------------------------------------------------------------------------------ physics */

function forces(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const cx = 280, cy = 190, bw = 120, bh = 86;
  const all = f.forces as { id: string; size: number; dir: number; label: string; faint: boolean }[];
  const big = Math.max(1, ...all.filter((x) => !x.faint).map((x) => x.size), f.resultant.size);
  const base = el("g", {}, g);
  el("line", { x1: 30, x2: 530, y1: cy + bh / 2, y2: cy + bh / 2, stroke: C.ln, "stroke-width": 2 }, base);
  el("rect", { x: cx - bw / 2, y: cy - bh / 2, width: bw, height: bh, rx: 6, fill: C.pn, stroke: C.dim, "stroke-width": 2 }, base);
  el("text", { x: cx, y: cy + 6, "text-anchor": "middle", ...mono(17) }, base, f.body || "");
  const draw = (p: V, dir: number, label: string, colour: string, thick: number, len: number, dy = 0) => {
    const r = (dir * Math.PI) / 180, dx = Math.cos(r), dv = -Math.sin(r);
    const sx = cx + dx * (bw / 2), sy = cy + dy + dv * (bh / 2), ex = sx + dx * len, ey = sy + dv * len;
    arrow(p, sx, sy, ex, ey, colour, thick);
    el("text", { x: ex + dx * 14, y: ey + dv * 14 + (Math.abs(dx) > 0.5 ? -12 : 8), "text-anchor": dx > 0.5 ? "end" : dx < -0.5 ? "start" : "middle", ...hand(24, colour) }, p, label);
  };
  all.forEach((fo, i) => draw(part(g, fo.id, fo.faint ? { opacity: 0.55 } : {}), fo.dir, fo.label, fo.faint ? C.dim : SERIES[i % 3], fo.faint ? 2.5 : 4,
    fo.faint ? 60 : 40 + (fo.size / big) * 130));
  const r = f.resultant as { id: string; size: number; dir: number; label: string };
  const p = part(g, r.id);
  if (r.size > 1e-9) draw(p, r.dir, "resultant " + r.label, C.ne, 6, 40 + (r.size / big) * 130, 150);
  else el("text", { x: cx, y: cy + 160, "text-anchor": "middle", ...hand(28, C.ne) }, p, "balanced: no resultant");
}

function symbol(p: V, kind: string, x: number, y: number, vertical: boolean, label: string) {
  const t = vertical ? `rotate(90 ${x} ${y})` : "";
  const s = el("g", t ? { transform: t } : {}, p);
  el("rect", { x: x - 30, y: y - 16, width: 60, height: 32, fill: C.pn }, s);     // cut the wire
  if (kind === "cell" || kind === "battery") {
    el("line", { x1: x - 30, x2: x - 6, y1: y, y2: y, stroke: C.dim, "stroke-width": 2 }, s); el("line", { x1: x + 6, x2: x + 30, y1: y, y2: y, stroke: C.dim, "stroke-width": 2 }, s);
    el("line", { x1: x - 6, x2: x - 6, y1: y - 18, y2: y + 18, stroke: C.am, "stroke-width": 3 }, s); el("line", { x1: x + 6, x2: x + 6, y1: y - 9, y2: y + 9, stroke: C.am, "stroke-width": 5 }, s);
  } else if (kind === "lamp" || kind === "ammeter" || kind === "voltmeter" || kind === "motor") {
    el("line", { x1: x - 30, x2: x + 30, y1: y, y2: y, stroke: C.dim, "stroke-width": 2 }, s);
    el("circle", { cx: x, cy: y, r: 16, fill: C.pn, stroke: C.am, "stroke-width": 2.5 }, s);
    if (kind === "lamp") { el("line", { x1: x - 11, y1: y - 11, x2: x + 11, y2: y + 11, stroke: C.am, "stroke-width": 2 }, s); el("line", { x1: x - 11, y1: y + 11, x2: x + 11, y2: y - 11, stroke: C.am, "stroke-width": 2 }, s); }
    else el("text", { x, y: y + 6, "text-anchor": "middle", ...mono(16, C.am) }, s, kind === "ammeter" ? "A" : kind === "voltmeter" ? "V" : "M");
  } else if (kind === "switch") {
    el("line", { x1: x - 30, x2: x - 14, y1: y, y2: y, stroke: C.dim, "stroke-width": 2 }, s); el("line", { x1: x + 14, x2: x + 30, y1: y, y2: y, stroke: C.dim, "stroke-width": 2 }, s);
    el("line", { x1: x - 14, y1: y, x2: x + 12, y2: y - 14, stroke: C.am, "stroke-width": 2.5 }, s);
  } else {
    el("line", { x1: x - 30, x2: x + 30, y1: y, y2: y, stroke: C.dim, "stroke-width": 2 }, s);
    el("rect", { x: x - 22, y: y - 10, width: 44, height: 20, fill: C.pn, stroke: C.am, "stroke-width": 2.5 }, s);
    if (kind === "variable resistor") arrow(s, x - 24, y + 16, x + 24, y - 16, C.am, 2);
    if (kind !== "resistor" && kind !== "variable resistor") el("text", { x, y: y + 5, "text-anchor": "middle", ...mono(10, C.am) }, s, kind.slice(0, 6));
  }
  el("text", { x: vertical ? x + 24 : x, y: vertical ? y + 6 : y - 24, "text-anchor": vertical ? "start" : "middle", ...hand(22, C.ink) }, p, label);
}

function circuit(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const items = f.items as { id: string; kind: string; label: string; branch: number }[];
  const wire = { fill: "none", stroke: C.dim, "stroke-width": 2 };
  if (f.layout === "parallel") {
    el("path", { d: "M80 80 H480 V360 H80 Z", ...wire }, g);
    el("path", { d: "M180 80 V220 H480", ...wire }, g);
    const main = items.filter((i) => !i.branch), b1 = items.filter((i) => i.branch === 1), b2 = items.filter((i) => i.branch === 2);
    main.forEach((it, k) => symbol(part(g, it.id), it.kind, 80, 140 + ((k + 0.5) / main.length) * 180, true, it.label));
    b1.forEach((it, k) => symbol(part(g, it.id), it.kind, 220 + ((k + 0.5) / b1.length) * 240, 220, false, it.label));
    b2.forEach((it, k) => symbol(part(g, it.id), it.kind, 220 + ((k + 0.5) / b2.length) * 240, 360, false, it.label));
    return;
  }
  el("path", { d: "M80 80 H480 V360 H80 Z", ...wire }, g);
  const slots: [number, number, boolean][] = [[180, 80, false], [380, 80, false], [480, 220, true], [380, 360, false], [180, 360, false], [80, 220, true]];
  items.forEach((it, k) => { const [x, y, v] = slots[k % slots.length]; symbol(part(g, it.id), it.kind, x, y, v, it.label); });
}

function rays(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const fl = f.f as number, u = f.u as number, v = f.v as number | undefined, h = f.h as number, ih = f.image_h as number | undefined;
  const span = Math.max(u, Math.abs(v ?? 0), fl * 2, 1) * 1.15, k = 250 / span, hk = 120 / Math.max(Math.abs(h), Math.abs(ih ?? 0), 1);
  const X = (d: number) => 280 + d * k, Y = (y: number) => 220 - y * hk;
  const base = el("g", {}, g);
  el("line", { x1: 20, x2: 540, y1: 220, y2: 220, stroke: C.ln, "stroke-width": 1.5 }, base);
  const mirror = f.optic === "plane mirror";
  if (mirror) el("line", { x1: 280, x2: 280, y1: 60, y2: 380, stroke: C.sk, "stroke-width": 4 }, base);
  else el("ellipse", { cx: 280, cy: 220, rx: f.optic === "concave lens" ? 8 : 14, ry: 160, fill: "#86c7e31a", stroke: C.sk, "stroke-width": 2 }, base);
  const fp = part(g, "focus");
  if (!mirror) for (const s of [-1, 1]) { el("circle", { cx: X(s * fl), cy: 220, r: 5, fill: C.dim }, fp); el("text", { x: X(s * fl), y: 248, "text-anchor": "middle", ...hand(22, C.dim) }, fp, "F"); }
  const ob = part(g, "object");
  arrow(ob, X(-u), 220, X(-u), Y(h), C.am, 3.5);
  const rp = part(g, "rays");
  const ip = part(g, "image");
  if (v == null || ih == null) {
    el("text", { x: 300, y: 60, ...hand(24, C.co) }, ip, "no image: rays leave parallel");
    el("line", { x1: X(-u), y1: Y(h), x2: 280, y2: Y(h), stroke: C.am, "stroke-width": 2 }, rp);
    return;
  }
  const imgX = mirror ? X(u) : X(v), imgY = Y(ih), ox = X(-u), oy = Y(h), real = v > 0 && !mirror;
  const ray = (x0: number, y0: number, x1: number, y1: number) => el("line", { x1: x0, y1: y0, x2: x1, y2: y1, stroke: C.am, "stroke-width": 2 }, rp);
  const ghost = (x0: number, y0: number, x1: number, y1: number) => el("line", { x1: x0, y1: y0, x2: x1, y2: y1, stroke: C.am, "stroke-width": 1.5, "stroke-dasharray": "6 6", opacity: 0.7 }, rp);
  const on = (x0: number, y0: number, x1: number, y1: number, toX: number): [number, number] => [toX, y0 + ((y1 - y0) * (toX - x0)) / (x1 - x0 || 1e-9)];
  if (mirror) {
    for (const my of [oy, (oy + 220) / 2]) {                     // each ray bounces back; behind the mirror they meet at the image
      ray(ox, oy, 280, my);
      const [ex, ey] = on(280, my, 280 + (280 - ox), my + (my - oy), 40);
      ray(280, my, ex, ey);
      ghost(280, my, imgX, imgY);
    }
  } else {
    ray(ox, oy, 280, oy);                                         // in parallel to the axis...
    ray(ox, oy, 280, 220);                                        // ...and one through the centre
    if (real) {
      ray(280, oy, ...on(280, oy, imgX, imgY, 540));              // both pass through the image point and on
      ray(280, 220, ...on(ox, oy, 280, 220, 540));
    } else {
      const [ex, ey] = on(imgX, imgY, 280, oy, 540);
      ray(280, oy, ex, ey);
      ray(280, 220, ...on(ox, oy, 280, 220, 540));
      ghost(280, oy, imgX, imgY);                                 // traced back, they meet where the image seems to be
      ghost(280, 220, imgX, imgY);
    }
  }
  arrow(ip, imgX, 220, imgX, imgY, C.ne, 3.5);
  if (!real) ip.setAttribute("stroke-dasharray", "6 5");
  el("text", { x: imgX + 10, y: imgY + (ih < 0 ? 26 : -10), ...hand(22, C.ne) }, ip, String(f.image ?? "image"));
}

function motion(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const vt = f.graph !== "s-t", a = vt ? "v0" : "s0", b = vt ? "v1" : "s1";
  const segs = f.segments as Record<string, any>[];     // eslint-disable-line @typescript-eslint/no-explicit-any
  const tMax = Math.max(...segs.map((s) => s.t1), 1), yMax = Math.max(...segs.flatMap((s) => [s[a], s[b]]), 1);
  const X = (t: number) => 60 + (t / tMax) * 460, Y = (y: number) => 390 - (y / yMax) * 330;
  const base = el("g", {}, g);
  arrow(base, 60, 390, 535, 390, C.dim, 2); arrow(base, 60, 390, 60, 40, C.dim, 2);
  el("text", { x: 530, y: 418, "text-anchor": "end", ...mono(14, C.dim) }, base, "t / s");
  el("text", { x: 70, y: 46, ...mono(14, C.dim) }, base, vt ? "v / m/s" : "s / m");
  segs.forEach((s, i) => {
    const p = part(g, s.id), col = SERIES[i % 3];
    if (vt) el("path", { d: `M${X(s.t0)} 390 L${X(s.t0)} ${Y(s[a])} L${X(s.t1)} ${Y(s[b])} L${X(s.t1)} 390 Z`, fill: col, opacity: 0.14 }, p);
    el("line", { x1: X(s.t0), y1: Y(s[a]), x2: X(s.t1), y2: Y(s[b]), stroke: col, "stroke-width": 3.5, "stroke-linecap": "round" }, p);
    const note = vt ? `a = ${fmt(s.gradient)}` + (s.area != null ? `, area ${fmt(s.area)}` : "") : `v = ${fmt(s.gradient)}`;
    el("text", { x: (X(s.t0) + X(s.t1)) / 2, y: Math.min(Y(s[a]), Y(s[b])) - 14, "text-anchor": "middle", ...hand(22, col) }, p, note);
  });
}

function wave(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 360");
  const time = f.axis === "time", lam = 220, A = 90, y0 = 180;
  const base = el("g", {}, g);
  el("line", { x1: 30, x2: 540, y1: y0, y2: y0, stroke: C.ln, "stroke-width": 1.5 }, base);
  el("text", { x: 536, y: y0 + 24, "text-anchor": "end", ...mono(13, C.dim) }, base, time ? "time" : "distance");
  let d = "";
  for (let x = 0; x <= 2 * lam; x += 4) d += (x ? "L" : "M") + (60 + x) + " " + (y0 - A * Math.sin((2 * Math.PI * x) / lam)).toFixed(1);
  el("path", { d, fill: "none", stroke: C.sk, "stroke-width": 3 }, part(g, "wave"));
  const am = part(g, "amplitude"), cx = 60 + lam / 4;
  arrow(am, cx, y0, cx, y0 - A, C.am, 2.5, true);
  el("text", { x: cx + 10, y: y0 - A / 2, ...hand(24) }, am, `A = ${fmt(f.amplitude)}`);
  const wl = part(g, time ? "period" : "wavelength");
  arrow(wl, 60 + lam / 4, y0 - A - 26, 60 + lam / 4 + lam, y0 - A - 26, C.co, 2.5, true);
  el("text", { x: 60 + lam * 0.75, y: y0 - A - 38, "text-anchor": "middle", ...hand(24, C.co) }, wl, `${time ? "T" : "λ"} = ${fmt(f.wavelength)}`);
}

/* ------------------------------------------------------------------------------------------------ chemistry */

function boxes(g: V, nodes: { id: string; text: string; via?: string }[], loop = false) {
  const n = nodes.length, h = 52, gap = Math.min(96, 400 / Math.max(1, n - 1 || 1)), top = 24, w = 280, x = 120;
  g.setAttribute("viewBox", `0 0 560 ${Math.max(240, top + (n - 1) * gap + h + 30)}`);
  nodes.forEach((nd, i) => {
    const p = part(g, nd.id), y = top + i * gap, last = i === n - 1;
    if (i) {
      const y0 = top + (i - 1) * gap + h + 3, y1 = y - 5;
      arrow(p, x + w / 2, y0, x + w / 2, y1, C.dim, 2);
      if (nd.via) el("text", { x: x + w / 2 + 16, y: (y0 + y1) / 2 + 8, ...hand(23) }, p, nd.via);
    }
    el("rect", { x, y, width: w, height: h, rx: 12, fill: last ? "#5dff7a14" : C.pn, stroke: last ? C.ne : C.ln, "stroke-width": 2 }, p);
    el("text", { x: x + w / 2, y: y + h / 2 + 6, "text-anchor": "middle", ...mono(nd.text.length > 26 ? 13 : 16, last ? C.ne : C.ink) }, p, nd.text);
  });
  if (loop && n > 1) {
    const y0 = top + (n - 1) * gap + h / 2, y1 = top + h / 2;
    el("path", { d: `M${x + w} ${y0} H${x + w + 40} V${y1} H${x + w + 6}`, fill: "none", stroke: C.dim, "stroke-width": 2 }, g);
    arrowHead(g, x + w + 4, y1, Math.PI, C.dim);
  }
}
const route = (g: V, f: F) => boxes(g, f.nodes);
const flow = (g: V, f: F) => boxes(g, f.nodes, !!f.loop);

function energy(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const r = f.reactants.level as number, p = f.products.level as number, peak = (f.peak as number | null) ?? Math.max(r, p);
  const lo = Math.min(r, p, peak) - 30, hi = Math.max(r, p, peak) + 30, Y = (e: number) => 390 - ((e - lo) / (hi - lo)) * 340;
  const base = el("g", {}, g);
  arrow(base, 50, 400, 50, 30, C.dim, 2);
  el("text", { x: 60, y: 40, ...mono(14, C.dim) }, base, "energy / kJ/mol");
  const rg = part(g, "reactants");
  el("line", { x1: 70, x2: 190, y1: Y(r), y2: Y(r), stroke: C.am, "stroke-width": 4 }, rg);
  el("text", { x: 130, y: Y(r) - 10, "text-anchor": "middle", ...hand(22) }, rg, `${f.reactants.label || "reactants"} ${fmt(r)}`);
  const pg = part(g, "products");
  el("line", { x1: 380, x2: 500, y1: Y(p), y2: Y(p), stroke: C.sk, "stroke-width": 4 }, pg);
  el("text", { x: 440, y: Y(p) + 28, "text-anchor": "middle", ...hand(22, C.sk) }, pg, `${f.products.label || "products"} ${fmt(p)}`);
  if (f.peak != null) {
    const pk = part(g, "peak");
    el("path", { d: `M190 ${Y(r)} C250 ${Y(r)} 250 ${Y(peak)} 285 ${Y(peak)} S320 ${Y(p)} 380 ${Y(p)}`, fill: "none", stroke: C.ink, "stroke-width": 2.5 }, pk);
    const ea = part(g, "ea");
    arrow(ea, 215, Y(r), 215, Y(peak), C.co, 2.5);
    el("text", { x: 222, y: (Y(r) + Y(peak)) / 2, ...hand(22, C.co) }, ea, `Ea = ${fmt(f.ea)}`);
  }
  const dh = part(g, "dH");
  el("line", { x1: 190, x2: 520, y1: Y(r), y2: Y(r), stroke: C.am, "stroke-width": 1.5, "stroke-dasharray": "6 6" }, dh);
  arrow(dh, 515, Y(r), 515, Y(p), C.ne, 3);
  el("text", { x: 505, y: (Y(r) + Y(p)) / 2 + 6, "text-anchor": "end", ...hand(24, C.ne) }, dh, `ΔH = ${fmt(f.dH)}`);
}

function dotcross(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const atoms = f.atoms as { id: string; symbol: string; outer: number; charge: string; mark: string }[];
  const bonds = f.bonds as { a: string; b: string; shared: number }[];
  const R = 62, at: Record<string, [number, number]> = {};
  const hub = atoms.reduce((best, a) => (bonds.filter((b) => b.a === a.id || b.b === a.id).length > bonds.filter((b) => b.a === best.id || b.b === best.id).length ? a : best), atoms[0]);
  const others = atoms.filter((a) => a !== hub);
  at[hub.id] = [280, 220];
  others.forEach((a, i) => { const ang = Math.PI + (i * 2 * Math.PI) / Math.max(1, others.length) + (others.length === 2 ? Math.PI / 4 : 0); at[a.id] = [280 + Math.cos(ang) * R * 1.65, 220 + Math.sin(ang) * R * 1.65]; });
  const mark = (p: V, x: number, y: number, kind: string, col: string) => {
    if (kind === "dot") el("circle", { cx: x, cy: y, r: 4.5, fill: col }, p);
    else { el("line", { x1: x - 5, y1: y - 5, x2: x + 5, y2: y + 5, stroke: col, "stroke-width": 2.5 }, p); el("line", { x1: x - 5, y1: y + 5, x2: x + 5, y2: y - 5, stroke: col, "stroke-width": 2.5 }, p); }
  };
  const used: Record<string, number> = {};
  for (const a of atoms) {
    const p = part(g, a.id), [x, y] = at[a.id];
    el("circle", { cx: x, cy: y, r: R, fill: "none", stroke: C.dim, "stroke-width": 2 }, p);
    el("text", { x, y: y + 12, "text-anchor": "middle", ...serif(36) }, p, a.symbol);
    if (a.charge) el("text", { x: x + R - 6, y: y - R + 14, ...mono(16, C.co) }, p, a.charge);
  }
  for (const b of bonds) {
    const p = part(g, `${b.a}-${b.b}`), [x0, y0] = at[b.a], [x1, y1] = at[b.b], mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const dx = -(y1 - y0), dy = x1 - x0, n = Math.hypot(dx, dy) || 1, A = atoms.find((a) => a.id === b.a)!, B = atoms.find((a) => a.id === b.b)!;
    for (let k = 0; k < b.shared; k++) {
      const off = (k - (b.shared - 1) / 2) * 14, px = mx + (dx / n) * off, py = my + (dy / n) * off, tx = (x1 - x0) / (n || 1) * 7, ty = (y1 - y0) / (n || 1) * 7;
      mark(p, px - tx, py - ty, A.mark, C.am); mark(p, px + tx, py + ty, B.mark, C.sk);
    }
    used[b.a] = (used[b.a] ?? 0) + b.shared; used[b.b] = (used[b.b] ?? 0) + b.shared;
  }
  for (const a of atoms) {                                        // the electrons he didn't share, in pairs round the shell
    const p = g.querySelector(`[data-part="${a.id}"]`)!, [x, y] = at[a.id], left = Math.max(0, a.outer - (used[a.id] ?? 0));
    const away = Math.atan2(y - 220, x - 280) || -Math.PI / 2;
    for (let e = 0; e < left; e++) {
      const ang = away + (Math.floor(e / 2) - (Math.ceil(left / 2) - 1) / 2) * 0.9 + (e % 2 ? 0.14 : -0.14);
      mark(p, x + Math.cos(ang) * R, y + Math.sin(ang) * R, a.mark, a.mark === "dot" ? C.sk : C.am);
    }
  }
}

function particles(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 300");
  const states = f.states as string[], w = 150, gap = states.length > 1 ? (560 - 40 - states.length * w) / (states.length - 1) : 0;
  states.forEach((s, i) => {
    const p = part(g, s), x = 20 + i * (w + gap), y = 60;
    el("rect", { x, y, width: w, height: 150, rx: 6, fill: "none", stroke: C.dim, "stroke-width": 2 }, p);
    const dots: [number, number][] = [];
    if (s === "solid") for (let r = 0; r < 5; r++) for (let c = 0; c < 5; c++) dots.push([x + 19 + c * 28, y + 19 + r * 28]);
    else if (s === "liquid") for (let k = 0; k < 18; k++) dots.push([x + 16 + ((k * 37) % 118), y + 70 + ((k * 23) % 70)]);
    else for (let k = 0; k < 6; k++) dots.push([x + 20 + ((k * 53) % 110), y + 20 + ((k * 41) % 110)]);
    for (const [dx, dy] of dots) el("circle", { cx: dx, cy: dy, r: 11, fill: C.pn, stroke: C.am, "stroke-width": 2 }, p);
    el("text", { x: x + w / 2, y: y + 185, "text-anchor": "middle", ...hand(26, C.ink) }, p, s);
    if (i && f.change) { const ax = x - gap + 8; arrow(g, ax, 135, x - 8, 135, C.ne, 2.5); el("text", { x: (ax + x) / 2, y: 120, "text-anchor": "middle", ...hand(22, C.ne) }, g, f.change); }
  });
}

function electrolysis(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const base = el("g", {}, g);
  el("path", { d: "M90 150 V390 H470 V150", fill: "#86c7e30f", stroke: C.dim, "stroke-width": 2.5 }, base);
  el("text", { x: 280, y: 420, "text-anchor": "middle", ...mono(14, C.dim) }, base, f.electrolyte || "");
  el("path", { d: "M170 110 V60 H390 V110", fill: "none", stroke: C.dim, "stroke-width": 2 }, base);
  el("line", { x1: 270, x2: 270, y1: 46, y2: 74, stroke: C.am, "stroke-width": 3 }, base); el("line", { x1: 284, x2: 284, y1: 52, y2: 68, stroke: C.am, "stroke-width": 5 }, base);
  const prods = (f.products ?? {}) as Record<string, string>;
  for (const [side, x, sign] of [["anode", 170, "+"], ["cathode", 390, "−"]] as const) {
    const p = part(g, side);
    el("rect", { x: x - 12, y: 110, width: 24, height: 190, fill: C.ln, stroke: side === "anode" ? C.co : C.sk, "stroke-width": 2 }, p);
    el("text", { x, y: 100, "text-anchor": "middle", ...hand(24, side === "anode" ? C.co : C.sk) }, p, `${side} (${sign})`);
    if (prods[side]) el("text", { x, y: 330, "text-anchor": "middle", ...hand(22, C.ne) }, p, prods[side]);
  }
  const ions = f.ions as { id: string; symbol: string; to: string; discharged: boolean }[];
  const toA = ions.filter((i) => i.to === "anode"), toC = ions.filter((i) => i.to === "cathode");
  for (const [list, x0, dir] of [[toA, 250, -1], [toC, 310, 1]] as const) list.forEach((ion, k) => {
    const p = part(g, ion.id), y = 175 + k * 48;
    el("text", { x: x0, y, "text-anchor": "middle", ...mono(ion.discharged ? 19 : 16, ion.discharged ? C.ne : C.ink) }, p, ion.symbol);
    arrow(p, x0 + dir * 22, y - 6, x0 + dir * 46, y - 6, ion.discharged ? C.ne : C.dim, 2);
  });
}

/* ------------------------------------------------------------------------------------------------ English and humanities */

function source(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 400");
  el("rect", { x: 20, y: 20, width: 520, height: 360, rx: 14, fill: C.pn, stroke: C.ln, "stroke-width": 2 }, g);
  if (f.label) el("text", { x: 44, y: 64, ...serif(30, C.am) }, part(g, "label"), f.label);
  let y = 104;
  if (f.provenance) y += wrapText(part(g, "provenance"), f.provenance, 44, y, 470, mono(14, C.dim), 22) + 18;
  if (f.text) wrapText(part(g, "text"), `“${f.text}”`, 44, y + 10, 470, { ...serif(22), "font-style": "normal" }, 30);
}

function peel(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 440");
  const keys = (["point", "evidence", "explain", "link"] as const).filter((k) => f[k]), h = 420 / Math.max(1, keys.length);
  keys.forEach((k, i) => {
    const p = part(g, k), y = 10 + i * h;
    el("rect", { x: 20, y, width: 520, height: h - 12, rx: 12, fill: C.pn, stroke: SERIES[i % 3], "stroke-width": 2 }, p);
    el("text", { x: 44, y: y + 46, ...serif(40, SERIES[i % 3]) }, p, k[0].toUpperCase());
    wrapText(p, f[k], 88, y + 30, 430, mono(14), 21);
  });
}

function timeline(g: V, f: F) {
  g.setAttribute("viewBox", "0 0 560 260");
  const evs = f.events as { id: string; when: string; label: string }[];
  el("line", { x1: 30, x2: 530, y1: 130, y2: 130, stroke: C.dim, "stroke-width": 2.5 }, g);
  evs.forEach((e, i) => {
    const p = part(g, e.id), x = 50 + ((i + 0.5) / evs.length) * 460, up = i % 2 === 0;
    el("circle", { cx: x, cy: 130, r: 8, fill: C.am }, p);
    el("text", { x, y: up ? 104 : 168, "text-anchor": "middle", ...mono(15, C.am) }, p, e.when);
    wrapText(p, e.label, x, up ? 60 : 196, 140, { ...hand(21, C.ink), "text-anchor": "middle" }, 22);
  });
}

/* ------------------------------------------------------------------------------------------------ Ember's own drawing */

const SAFE_TAGS = new Set(["g", "rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "tspan"]);
const SAFE_ATTRS = new Set(["x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "width", "height", "d", "points", "fill", "stroke", "stroke-width",
  "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "fill-opacity", "font-size", "font-weight", "font-style", "text-anchor", "transform"]);
const unesc = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
/** Ember's own drawing, already cleaned by the server, read by a tokenizer that keeps only plain shapes and text (a second lock:
 *  nothing is ever parsed as HTML, ids become data-part so they can't clash with the page). */
function drawing(g: V, f: F) {
  const svg = String(f.svg ?? ""), vb = /<svg[^>]*\sviewBox="([\d.\s-]+)"/.exec(svg);
  g.setAttribute("viewBox", vb ? vb[1] : "0 0 400 300");
  const stack: V[] = [g];
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>|([^<]+)/g)) {
    const top = stack[stack.length - 1];
    if (m[5] != null) { if (m[5].trim() && (top.tag === "text" || top.tag === "tspan")) top.text = (top.text ?? "") + unesc(m[5]); continue; }
    const [, close, tag, rest, self] = m;
    if (!SAFE_TAGS.has(tag)) continue;
    if (close) { if (stack.length > 1 && top.tag === tag) stack.pop(); continue; }
    const e = new V(tag);
    for (const a of rest.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) {
      if (a[1] === "id") { e.setAttribute("data-part", unesc(a[2])); e.classList.add("fp"); }
      else if (SAFE_ATTRS.has(a[1]) && !/url\(|script/i.test(a[2])) e.setAttribute(a[1], unesc(a[2]));
    }
    top.appendChild(e);
    if (!self) stack.push(e);
  }
}

const DRAW: Record<string, (g: V, f: F) => void> = {
  graph, cross, numberline, triangle, table, tree, forces, circuit, rays, motion, wave, route, energy, dotcross, particles, electrolysis,
  source, peel, timeline, flow, drawing,
};
export const KINDS = Object.keys(DRAW);

/** One figure as plain nodes. A kind it doesn't know gives an empty figure; the lesson still plays. */
export function buildFigure(fig: MethodFigure): V {
  const g = new V("svg");
  g.setAttribute("viewBox", "0 0 560 440");
  try { DRAW[fig.kind]?.(g, fig as F); }
  catch { g.kids = []; }
  return g;
}

/** Puts a built figure into an <svg> on the page. */
export function mount(svg: SVGSVGElement, fig: V) {
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  svg.setAttribute("viewBox", fig.attrs.viewBox);
  const add = (v: V, into: Element) => {
    const e = document.createElementNS(NS, v.tag);
    for (const k in v.attrs) e.setAttribute(k, v.attrs[k]);
    if (v.text != null) e.textContent = v.text;
    into.appendChild(e);
    v.kids.forEach((k) => add(k, e));
  };
  fig.kids.forEach((k) => add(k, svg));
}
