/* Cyph on a board, staying small (docs/mockups/study3/board-cyph.html): his face in the corner stretches into a few
   choices, says what he is reading, and drops an answer under it. lib/boardCyph.ts decides all of it; this only draws it. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api } from "../../lib/api";
import { BoardCyph, type CyphState, type Deps } from "../../lib/boardCyph";
import type { Cam } from "../../lib/pencil";
import { toast } from "../../lib/toast";
import type { LookPart } from "../../lib/types";
import { canRecord, record, type Recording } from "../../lib/webMic";
import { errText, Icon } from "../kit";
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

interface Mic { on: boolean; busy: boolean; tap: () => void }
/** Say the question instead of typing it: tap, talk, tap again. Undefined where there is no microphone or no hearing. */
function useMic(asking: boolean, onText: (t: string) => void): Mic | undefined {
  const [ready, setReady] = useState(false), [on, setOn] = useState(false), [busy, setBusy] = useState(false);
  const rec = useRef<Recording | null>(null), turn = useRef(0);
  useEffect(() => {
    if (!asking) return;
    let dead = false;
    if (canRecord()) void api.voiceReady().then((r) => { if (!dead) setReady(r.stt); }).catch(() => {});
    return () => { dead = true; turn.current++; rec.current?.cancel(); rec.current = null; setOn(false); setBusy(false); };
  }, [asking]);
  const tap = async () => {
    if (busy) return;
    const mine = turn.current, r = rec.current;
    setBusy(true);
    try {
      if (!r) {
        const got = await record();
        if (mine !== turn.current) return got.cancel();
        rec.current = got;
        setOn(true);
        return;
      }
      rec.current = null;
      setOn(false);
      const { splitPcm } = await import("../../lib/phoneVoice"), sound = await r.stop(), said: string[] = [];
      for (const p of sound ? splitPcm(sound) : []) said.push((await api.hear(p)).text.trim());
      if (mine !== turn.current) return;
      const text = said.filter(Boolean).join(" ");
      if (text) onText(text); else toast("I didn't catch that. Try again?");
    } catch (e) {
      if (mine === turn.current) toast((e as Error)?.name === "NotAllowedError" ? "Safari is blocking the microphone for Cyph. Allow it in the page settings." : errText(e));
    } finally { if (mine === turn.current) setBusy(false); }
  };
  return ready ? { on, busy, tap: () => void tap() } : undefined;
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
  const open = s.mode === "choose" || s.mode === "ask" || s.mode === "look";
  return (
    <>
      <div className={"bcy" + (open ? " open" : "")} onKeyDown={(e) => { if (e.key === "Escape" && s.mode !== "look" && open) { e.stopPropagation(); onAskClose(); } }}>
        {open && (
          <div className="bcy-acts" key={s.mode}>
            {s.mode === "look" && <span className="bcy-st" role="status">{s.status}</span>}
            {s.mode === "ask" ? <AskBox mic={mic} onAsk={onAsk} /> : s.acts.map((a) => <button key={a.label} className={a.go ? "go" : ""} onClick={() => void a.run()}>{a.label}</button>)}
          </div>
        )}
        <CyphButton open={false} waiting={(circled && s.mode === "idle") || s.waiting} mood={s.mood} expanded={open}
          label={s.waiting ? "Cyph (he has an answer for you)" : circled ? "Cyph (ask about what you circled)" : "Cyph"} onToggle={onTap} />
      </div>
      {s.card && (
        <section className="bcy-card" aria-label="Cyph's answer" aria-live="polite" key={s.card.text}>
          <p>{s.card.text}</p>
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
