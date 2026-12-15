/* Cards he got wrong on four different days. They stop repeating: Cyph explains the fact another way and offers a simpler card,
   and he decides which one comes back. The same box on the iPad, the phone and the PC. */
import "./study3.css";
import { useState } from "react";
import { api } from "../lib/api";
import { studyStuck } from "../lib/resources";
import { invalidate, useResource } from "../lib/store";
import { toast } from "../lib/toast";
import type { StuckCard } from "../lib/types";
import { Rich } from "../ui/Rich";
import { CardImage } from "./CardImage";

const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);

export function StuckView({ cards, busy, onHelp, onSettle }: { cards: StuckCard[]; busy: string | null; onHelp: (id: string) => void; onSettle: (id: string, simpler: boolean) => void }) {
  if (!cards.length) return null;
  return (
    <section className="s3-card s3-stuck" aria-label="Cards that keep slipping">
      <b>{cards.length} {cards.length === 1 ? "card keeps" : "cards keep"} slipping</b>
      <p className="s3-dim">You got {cards.length === 1 ? "it" : "each"} wrong on 4 different days, so I stopped repeating {cards.length === 1 ? "it" : "them"}.</p>
      {cards.map((c) => (
        <div key={c.id} className="s3-stuck-row">
          <CardImage imageId={c.image_id} />
          <Rich text={c.front} />
          <div className="s3-dim"><Rich text={c.back} /></div>
          {c.explain ? (
            <>
              <div className="s3-stuck-why"><Rich text={c.explain} /></div>
              {c.simpler && <div className="s3-stuck-new"><small className="s3-dim">A simpler card</small><Rich text={c.simpler.front} /><Rich text={c.simpler.back} /></div>}
              <div className="s3-row">
                {c.simpler && <button className="s3-btn s3-main" disabled={busy === c.id} onClick={() => onSettle(c.id, true)}>Use the simpler card</button>}
                <button className="s3-btn" disabled={busy === c.id} onClick={() => onSettle(c.id, false)}>Keep my card</button>
              </div>
            </>
          ) : <div className="s3-row"><button className="s3-btn s3-main" disabled={busy === c.id} onClick={() => onHelp(c.id)}>{busy === c.id ? "Thinking…" : "Help me with it"}</button></div>}
        </div>
      ))}
    </section>
  );
}

export function StuckCards() {
  const res = useResource(studyStuck());
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id);
    try { await fn(); await res.refresh(); } catch (e) { toast(errText(e)); } finally { setBusy(null); }
  };
  return <StuckView cards={res.data ?? []} busy={busy} onHelp={(id) => void run(id, () => api.studyStuckHelp(id))}
    onSettle={(id, simpler) => void run(id, async () => { await api.studyStuckSettle(id, simpler); invalidate("study"); toast("It's back in today's cards."); })} />;
}
