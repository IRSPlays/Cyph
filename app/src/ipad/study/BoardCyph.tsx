/* Cyph on a board, staying small (docs/mockups/study3/tutor.html): his face stays in the top bar, and a light strip under
   the bar holds his choices, what he is reading or how much there is to look at; an answer is a light card in the same place. lib/boardCyph.ts decides all of it; this only draws it. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BoardCyph, type CyphState, type Deps } from "../../lib/boardCyph";
import type { Cam } from "../../lib/pencil";
import type { LookPart } from "../../lib/types";
import { type Mic, useMic } from "../../lib/useMic";
import { Icon, Rich } from "../kit";
import { CyphButton } from "./CyphButton";

/** One controller for as long as the board screen is open. Its Deps are read fresh each time, so it always sees the board as it is now. */
export function useBoardCyph(deps: Deps, boardId: string | null): { cyph: BoardCyph; state: CyphState } {
  const now = useRef(deps);
  now.current = deps;
  const cyph = useMemo(() => new BoardCyph(new Proxy({} as Deps, { get: (_, k) => (now.current as unknown as Record<PropertyKey, unknown>)[k] })), []);
  const state = useSyncExternalStore(cyph.on, () => cyph.state, () => cyph.state);
  useEffect(() => () => cyph.leave(), [cyph, boardId]);
  return { cyph, state };
}

function AskBox({ mic: given, onAsk }: { mic?: Mic; onAsk: (q: string) => void }) {
  const [q, setQ] = useState("");
  const hear = useCallback((t: string) => setQ((was) => (was.trim() ? was.trim() + " " : "") + t), []);
  const mine = useMic(true, hear), mic = given ?? mine;
  return (
    <form className="bcy-ask" onSubmit={(e) => { e.preventDefault(); onAsk(q); }}>
      <input autoFocus aria-label="Ask about what you circled" placeholder={mic?.on ? "Listening. Tap the mic when you're done" : "Ask about what you circled"} enterKeyHint="send" value={q} maxLength={600} onChange={(e) => setQ(e.target.value)} />
      {mic && <button type="button" className={"bcy-mic" + (mic.on ? " on" : "")} aria-label={mic.on ? "Stop and use what you said" : "Say it instead"} disabled={mic.busy} onClick={mic.tap}>{mic.busy && !mic.on ? <span className="ip-spin" /> : <Icon k="mic" size={18} />}</button>}
      <button className="go" disabled={!q.trim()}>Ask</button>
    </form>
  );
}

export function CyphPill({ state: s, circled, mic, onTap, onAsk, onAskClose }: {
  state: CyphState; circled: boolean; mic?: Mic; onTap: () => void; onAsk: (q: string) => void; onAskClose: () => void;
}) {
  const open = s.mode === "choose" || s.mode === "ask" || s.mode === "look" || s.mode === "notes", busy = s.mode === "look";
  return (
    <>
      <div className="bcy" onKeyDown={(e) => { if (e.key === "Escape" && !busy && open) { e.stopPropagation(); onAskClose(); } }}>
        {open && (
          <div className="bcy-acts" key={s.mode}>
            {(busy || s.mode === "notes") && <span className="bcy-st" role="status">{busy && <i className="bcy-spin" />}{s.status}</span>}
            {s.mode === "ask" ? <AskBox mic={mic} onAsk={onAsk} /> : s.acts.map((a) => <button key={a.label} className={a.go ? "go" : ""} onClick={() => void a.run()}>{a.label}</button>)}
          </div>
        )}
        <CyphButton open={false} waiting={(circled && s.mode === "idle") || s.waiting} mood={s.mood} expanded={open}
          label={s.waiting ? "Cyph (he has an answer for you)" : circled ? "Cyph (ask about what you circled)" : "Cyph"} onToggle={onTap} />
      </div>
      {s.card && (
        <section className="bcy-card" aria-label="Cyph's answer" aria-live="polite" key={s.card.text}>
          <Rich className="bcy-t" text={s.card.text} />
          <div className="bcy-r">
            {s.card.note && <span className="bcy-n">{s.card.note}</span>}
            {s.card.acts.map((a) => <button key={a.label} className={a.go ? "go" : ""} onClick={() => void a.run()}>{a.label}</button>)}
          </div>
        </section>
      )}
    </>
  );
}

/** What he is reading, outlined on the board: the parts he is on glow, the ones he has read get a tick. */
export function LookBoxes({ parts, cam }: { parts: LookPart[]; cam: Cam }) {
  if (!parts.length) return null;
  return (
    <svg className="bcy-boxes" aria-hidden="true">
      {parts.map((p, i) => {
        const x = cam.x + p.x * cam.scale, y = cam.y + p.y * cam.scale;
        return (
          <g key={i}>
            <rect x={x} y={y} width={Math.max(1, p.w * cam.scale)} height={Math.max(1, p.h * cam.scale)} rx={12} className={p.state === "now" ? "bcy-scan" : p.state} />
            {p.state === "done" && parts.length > 1 && <path className="bcy-tick" d={`M${x + 14} ${y + 24}l6 6 11-13`} />}
          </g>
        );
      })}
    </svg>
  );
}
