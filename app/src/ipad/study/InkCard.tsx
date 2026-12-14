import { useState } from "react";
import { api } from "../../lib/api";
import { readLine } from "../../lib/inkCard";
import { invalidate } from "../../lib/store";
import { toast } from "../../lib/toast";
import type { StudyCard } from "../../lib/types";
import { errText } from "../kit";

/** Floating light-paper card created by circling ink or a PDF diagram in the iPad notebook. */
export function InkCard({ card, read, conf, onDone }: {
  card: StudyCard; read: string; conf: number; onDone: (kept: boolean) => void;
}) {
  const [front, setFront] = useState(card.front);
  const [back, setBack] = useState(card.back);
  const [busy, setBusy] = useState(false);
  const unsure = conf < 0.72;
  const line = readLine(read, conf);

  const keep = async () => {
    setBusy(true);
    try {
      await api.studyTriage(card.id, "keep", { front: front.trim() || card.front, back: back.trim() || card.back });
      invalidate("study");
      toast("Card kept.");
      onDone(true);
    } catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };

  const bin = async () => {
    setBusy(true);
    try {
      await api.studyTriage(card.id, "bin");
      invalidate("study");
      toast("Card binned.");
      onDone(false);
    } catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };

  return (
    <div className="nbf-inkcard" role="dialog" aria-label="New card from notebook">
      <header>
        <span className="nbf-eyebrow">Card from notebook</span>
        <button className="blz-x" aria-label="Close" disabled={busy} onClick={() => onDone(false)}>×</button>
      </header>
      <p className={"nbf-inkread" + (unsure ? " unsure" : "")}>{line}</p>
      <label className="blz-f">
        <span>Front</span>
        <input value={front} onChange={(e) => setFront(e.target.value)} />
      </label>
      <label className="blz-f">
        <span>Back</span>
        <textarea rows={3} value={back} onChange={(e) => setBack(e.target.value)} />
      </label>
      <div className="blz-acts">
        <button className="nbf-btn" disabled={busy} onClick={() => void bin()}>Bin</button>
        <button className="nbf-btn go" disabled={busy || !front.trim()} onClick={() => void keep()}>Keep card</button>
      </div>
    </div>
  );
}
