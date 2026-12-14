/* What Cyph merged last night: each pair of cards that said the same thing, now one card, with an Undo that splits them
   back exactly as they were (and they are never merged again). */
import "./shelf.css";
import { useState } from "react";
import { api } from "../../lib/api";
import { studyMerges } from "../../lib/resources";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { CardMerge } from "../../lib/types";
import { errText, Rich } from "../kit";

export function MergedView({ merges, onUndo, busy }: { merges: CardMerge[]; onUndo: (id: string) => void; busy?: string | null }) {
  const [open, setOpen] = useState(false);
  if (!merges.length) return null;
  return (
    <div className="ip-card ip-inner ip-merged">
      <div className="ip-row2">
        <b style={{ flex: 1 }}>Cyph merged {merges.length} {merges.length === 1 ? "pair" : "pairs"} of cards that said the same thing</b>
        {merges.length > 3 && <button className="ip-chip sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "See them"}</button>}
      </div>
      {(open || merges.length <= 3) && merges.map((m) => (
        <div key={m.id} className="ip-mergerow">
          <div><small>Now one card</small>{m.kept ? <><Rich text={m.kept.front} /><Rich text={m.kept.back} /></> : <i>since deleted</i>}</div>
          <div><small>Merged in</small><Rich text={m.gone.front} /><Rich text={m.gone.back} /></div>
          <button className="ip-chip sm" disabled={busy === m.id} onClick={() => onUndo(m.id)}>Undo</button>
        </div>
      ))}
    </div>
  );
}

export function Merged() {
  const res = useResource(studyMerges());
  const [busy, setBusy] = useState<string | null>(null);
  const undo = async (id: string) => {
    setBusy(id);
    try { await api.studyMergeUndo(id); toast("Split back into two cards."); invalidate("study"); await res.refresh(); }
    catch (e) { toast(errText(e)); }
    finally { setBusy(null); }
  };
  return <MergedView merges={res.data ?? []} onUndo={(id) => void undo(id)} busy={busy} />;
}
