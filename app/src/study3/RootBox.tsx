import "./study3.css";
import { useState } from "react";
import { api } from "../lib/api";
import { rootLine } from "../lib/skillmap";
import type { RootView } from "../lib/types";
import { Rich } from "../ui/Rich";

const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);
const SUB_COLORS: Record<string, string> = { Math: "#5dff7a", "A-Math": "#5b9fb8", Physics: "#d9984a", Chemistry: "#f08a73" };

/** Cross-subject root-cause check: appears on a dissection or under Today's "Coming up after". */
export function RootBox({ root, mid, onChange }: { root: RootView; mid: string; onChange: (next: RootView | null) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const color = SUB_COLORS[root.subject] ?? "var(--s3-am)";

  const submit = async () => {
    if (busy || !text.trim()) return;
    setBusy(true); setErr("");
    try { const r = await api.studyRootAnswer(mid, text.trim()); onChange(r.root); }
    catch (e) { setErr(errText(e)); }
    finally { setBusy(false); }
  };
  const skip = async () => {
    if (busy) return;
    setBusy(true); setErr("");
    try { const r = await api.studyRootSkip(mid); onChange(r.root); }
    catch (e) { setErr(errText(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className={`s3-rootbox s3-root-${root.state}`} style={{ ["--rc" as string]: color }}>
      <div className="s3-root-head">
        <span className="s3-root-tag">{root.subject}{root.level === "lower" ? " · lower sec" : ""}</span>
        <span className="s3-dim">{root.name}</span>
      </div>
      <p className="s3-root-why">{rootLine(root)}</p>
      {root.state === "asked" && root.ask && (
        <div className="s3-root-ask">
          <p className="s3-root-q"><Rich inline text={root.ask} /></p>
          <div className="s3-row">
            <input
              className="s3-root-in"
              inputMode="decimal"
              placeholder="Just the number"
              value={text}
              disabled={busy}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } }}
            />
            <button type="button" className="s3-btn s3-main" disabled={busy || !text.trim()} onClick={() => void submit()}>
              {busy ? "Checking…" : "Check"}
            </button>
            <button type="button" className="s3-btn" disabled={busy} onClick={() => void skip()}>Skip</button>
          </div>
          {err && <p className="s3-fail">{err}</p>}
        </div>
      )}
    </div>
  );
}
