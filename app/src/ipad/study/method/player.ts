/** Plays a method lesson on the page: writes each line, draws the teacher's pen strokes, lights up the figure and says each step.
 *  The approved mockup (docs/mockups/study3/method-lesson-subjects.html) is the reference for every timing and stroke. */
import katex from "katex";
import { buildFigure, mount } from "./figures";
import { lineHtml, pid, plan, stepLength, type MethodLesson, type Pen } from "./model";

const NS = "http://www.w3.org/2000/svg";
const COL = ["#93a284", "#d9984a", "#f08a73", "#86c7e3"];      // 0 grey, 1 amber, 2 coral, 3 sky: as in the mockup
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

export interface Voice { say(text: string, o: { signal: AbortSignal; onStart: () => void; onEnd: () => void }): Promise<boolean>; stop(): void }
export interface Hooks { step(i: number): void; progress(i: number, p: number): void; talk(on: boolean): void; end(): void }

export class BoardPlayer {
  at = -1;
  playing = true;
  muted = false;
  private timers: number[] = [];
  private tick = 0;
  private talkAbort: AbortController | null = null;
  private speaking = false;
  private ink!: SVGSVGElement;
  private shows: boolean;

  constructor(private board: HTMLDivElement, private done: HTMLDivElement, private fig: SVGSVGElement | null, private lesson: MethodLesson,
              private voice: Voice, private hooks: Hooks) {
    this.shows = lesson.steps.some((s) => s.pen.some((p) => p.do === "show"));
  }

  /** Clears the board and, when there is one, draws the figure with its parts waiting for the pen. */
  private reset() {
    this.stopAll();
    this.board.querySelectorAll(".mrow,.mpen,.mink").forEach((n) => n.remove());
    this.ink = document.createElementNS(NS, "svg") as SVGSVGElement;
    this.ink.setAttribute("class", "mink");
    this.board.prepend(this.ink);
    this.done.classList.remove("on");
    this.done.innerHTML = "";
    if (this.fig && this.lesson.figure) {
      mount(this.fig, buildFigure(this.lesson.figure));
      if (!this.shows) this.revealAll();                          // nothing to point at: the whole figure is there from the start
    }
  }
  private revealAll() { this.fig?.querySelectorAll(".fp").forEach((n) => n.classList.add("on")); }

  private stopAll() {
    this.timers.forEach(clearTimeout);
    this.timers = [];
    clearInterval(this.tick);
    this.talkAbort?.abort();
    this.talkAbort = null;
    this.voice.stop();
    this.speaking = false;
    this.hooks.talk(false);
  }
  private later(fn: () => void, ms: number) { this.timers.push(window.setTimeout(fn, ms)); }

  private box(id: string) {
    const n = this.board.querySelector<HTMLElement>(`[id="${id}"]`);
    if (!n) return null;
    const a = n.getBoundingClientRect(), b = this.board.getBoundingClientRect();
    return { n, x: a.left - b.left + this.board.scrollLeft, y: a.top - b.top + this.board.scrollTop, w: a.width, h: a.height };
  }
  private stroke(d: string, colour: string, dur: number, width: number, now: boolean) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d); p.setAttribute("stroke", colour); p.setAttribute("stroke-width", String(width));
    this.ink.appendChild(p);
    if (!now) {
      const len = typeof p.getTotalLength === "function" ? p.getTotalLength() : 400;
      p.style.setProperty("--len", String(len)); p.style.setProperty("--dur", dur + "s"); p.classList.add("draw");
    }
  }
  private note(text: string, x: number, y: number, c: number) {
    const s = document.createElement("span");
    s.className = "mpen c" + c; s.textContent = text; s.style.left = x + "px"; s.style.top = y + "px";
    this.board.appendChild(s);
    requestAnimationFrame(() => s.classList.add("on"));
  }

  private act(p: Pen, now: boolean) {
    if (p.do === "write") {
      const row = document.createElement("div");
      row.className = "mrow";
      row.innerHTML = (p.tag ? `<span class="mtag">${esc(p.tag)}</span>` : "") + `<div class="mex ${p.math ? "math" : "text"}">${lineHtml(this.lesson, p)}</div>`;
      this.board.insertBefore(row, this.done);
      this.board.querySelectorAll(".mrow").forEach((r) => r !== row && r.classList.add("past"));
      const ex = row.querySelector<HTMLElement>(".mex")!;
      if (now) { row.classList.add("on"); ex.classList.add("now"); }
      else requestAnimationFrame(() => { row.classList.add("on"); ex.style.setProperty("--dur", Math.min(2.6, 0.5 + p.text.length * 0.03) + "s"); ex.classList.add("w"); });
      row.scrollIntoView?.({ block: "nearest", behavior: now ? "auto" : "smooth" });
      return;
    }
    if (p.do === "mark") {
      const r = this.box(pid(p.on, p.part));
      if (!r) return;
      r.n.classList.add("pt", "c" + p.colour);
      r.n.closest(".mrow")?.classList.remove("past");
      const c = COL[p.colour] ?? COL[1];
      if (p.style === "circle") {
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2 + 10, ry = r.h / 2 + 6;
        let d = "";
        for (let t = 0; t <= 1.12; t += 0.02) {
          const a = -2.2 + t * Math.PI * 2, wob = 1 + 0.05 * Math.sin(t * 9);
          d += (t ? "L" : "M") + (cx + Math.cos(a) * rx * wob).toFixed(1) + " " + (cy + Math.sin(a) * ry * wob).toFixed(1);
        }
        this.stroke(d, c, 0.9, 2.4, now);
      } else if (p.style === "box") {
        const x0 = r.x - 5, y0 = r.y - 3, x1 = r.x + r.w + 5, y1 = r.y + r.h + 3;
        this.stroke(`M${x0} ${y0 + 2} L${x1} ${y0} L${x1 + 1} ${y1} L${x0 - 1} ${y1 + 1} Z`, c, 0.9, 2, now);
      } else {
        this.stroke(`M${r.x - 2} ${r.y + r.h + 2} Q${r.x + r.w / 2} ${r.y + r.h + 6} ${r.x + r.w + 3} ${r.y + r.h + 1}`, c, 0.6, 2.6, now);
      }
      if (p.note) { const note = p.note; if (now) this.note(note, r.x, r.y + r.h + 4, p.colour); else this.later(() => this.note(note, r.x, r.y + r.h + 4, p.colour), 500); }
      return;
    }
    if (p.do === "dim") {
      const r = this.box(pid(p.on, p.part));
      if (!r) return;
      r.n.classList.add("pt", "dim");
      if (p.note) this.note(p.note, r.x - 4, r.y - 22, 0);
      return;
    }
    if (p.do === "link") {
      const a = this.box(pid(p.from.on, p.from.part)), b = this.box(pid(p.to.on, p.to.part));
      if (!a || !b) return;
      a.n.classList.add("pt", "c" + p.colour); b.n.classList.add("pt", "c" + p.colour);
      const c = COL[p.colour] ?? COL[1], x0 = a.x + a.w / 2, y0 = a.y + a.h + 4, x1 = b.x + b.w / 2, y1 = b.y - 4, my = (y0 + y1) / 2;
      this.stroke(`M${x0} ${y0} C${x0} ${my} ${x1} ${my} ${x1} ${y1}`, c, 0.6, 2, now);
      const head = () => this.stroke(`M${x1 - 6} ${y1 - 8} L${x1} ${y1} L${x1 + 6} ${y1 - 8}`, c, 0.25, 2, now);
      if (now) head(); else this.later(head, 550);
      return;
    }
    this.fig?.querySelector(`[data-part="${p.fig.replace(/["\\]/g, "")}"]`)?.classList.add("on");
  }

  private finish() {
    const a = this.lesson.answer;
    this.revealAll();
    this.done.innerHTML = a ? `<div class="mcard"><small>Answer</small><div class="${a.math ? "" : "text"}">${a.math ? katex.renderToString(a.text, { throwOnError: false, strict: false }) : esc(a.text)}</div></div>` : "";
    requestAnimationFrame(() => this.done.classList.add("on"));
    this.hooks.end();
  }

  /** Plays step i from its start: the steps before it appear at once, this one is drawn and said. */
  go(i: number) {
    const steps = this.lesson.steps;
    if (i < 0 || i >= steps.length) return;
    this.reset();
    for (let k = 0; k < i; k++) for (const p of steps[k].pen) this.act(p, true);
    this.at = i;
    const s = steps[i];
    this.hooks.step(i);
    const timeline = plan(s), length = stepLength(s), last = i === steps.length - 1;
    for (const { at, pen } of timeline) this.later(() => this.act(pen, false), at);
    const penEnd = timeline.length ? timeline[timeline.length - 1].at + 1300 : 600;
    if (last) this.later(() => this.finish(), penEnd + 600);
    if (!this.muted) {
      this.talkAbort = new AbortController();
      this.speaking = true;
      void this.voice.say(s.say, { signal: this.talkAbort.signal, onStart: () => this.hooks.talk(true), onEnd: () => { this.hooks.talk(false); } })
        .finally(() => { this.speaking = false; });
    }
    let started = Date.now();
    this.tick = window.setInterval(() => {
      if (!this.playing) { started += 100; return; }
      const p = Math.min(1, (Date.now() - started) / length);
      this.hooks.progress(i, p);
      if (p >= 1 && !this.speaking) {
        clearInterval(this.tick);
        if (!last) this.go(i + 1);
        else this.playing = false;
      }
    }, 100);
  }

  setPlaying(on: boolean) {
    this.playing = on;
    if (!on) { this.talkAbort?.abort(); this.voice.stop(); this.speaking = false; this.hooks.talk(false); }
  }
  setMuted(on: boolean) {
    this.muted = on;
    if (on) { this.talkAbort?.abort(); this.voice.stop(); this.speaking = false; this.hooks.talk(false); }
  }
  destroy() { this.stopAll(); }
}
