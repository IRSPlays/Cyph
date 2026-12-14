/* The phone's card screen, pushed on top of Study like every sub-screen (the tab bar hides): a progress strip, Cyph's
   line, one cream card you tap to turn, and four grades that say when each brings the card back. */
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { cacheDueCards, cachedDueCards, flushCardReviews, queueCardReview } from "../lib/offlineCards";
import { studyDue } from "../lib/resources";
import { invalidate, useResource } from "../lib/store";
import type { DueCard } from "../lib/types";
import { CardImage } from "../study3/CardImage";
import { CyphSays } from "../study3/CyphSays";
import { Grades } from "../study3/Grades";
import { Bar, errText, Failed, Rich, say } from "./kit";
import "./study3.css";

export function StudyCards({ subject }: { subject?: string }) {
  const due = useResource(studyDue(subject));
  const [deck, setDeck] = useState<DueCard[] | null>(null);
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState(0);
  const [missed, setMissed] = useState<string[]>([]);
  // the deck holds still while you work through it; the resource refreshes after every grade
  useEffect(() => {
    if (due.data) {
      cacheDueCards(subject, due.data);
      if (deck === null) setDeck(due.data);
    } else if (due.error && deck === null) {
      const cached = cachedDueCards(subject);
      if (cached.length) setDeck(cached);
    }
  }, [due.data, due.error, deck, subject]);
  useEffect(() => {
    const sync = () => { void flushCardReviews((id, r) => api.studyReview(id, r)); };
    sync();
    addEventListener("online", sync);
    return () => { removeEventListener("online", sync); invalidate("study"); };
  }, []);
  const c = deck?.[i];

  const grade = async (r: 1 | 2 | 3 | 4) => {
    if (!c || busy) return;
    setBusy(true);
    try {
      try { await api.studyReview(c.id, r); }
      catch { queueCardReview(c.id, r); }
      setRun(r === 1 ? 0 : run + 1);
      if (r === 1) setMissed((m) => [...m, c.topic ?? c.front]);
      setShown(false);
      setI(i + 1);
    } catch (e) { say(errText(e)); } finally { setBusy(false); }
  };

  if (!deck) return <><Bar title="Cards" sub="Study" /><div className="bd">{due.error ? <Failed error={due.error} retry={() => void due.refresh()} /> : <div className="empty"><span className="spin" /></div>}</div></>;
  const total = deck.length;
  const line = !c
    ? (total ? `Done. ${total - missed.length} of ${total} you knew.${missed.length ? " The misses come back soon." : ""}` : "Nothing due right now. Come back later.")
    : run >= 3 ? `${run} in a row!` : missed.length && i > 0 && run === 0 ? "That one comes back soon. Next." : shown ? "How well did you know it?" : "Say it in your head, then tap to check.";

  return (
    <>
      <Bar title={c?.topic ?? "Cards"} sub={c ? `Study · ${i + 1} / ${total}` : "Study"} />
      <div className="bd p3-cards">
        <CyphSays layout="line" mood={!c ? "proud" : run >= 3 ? "excited" : "curious"} text={line} replies={[]} />
        <div className="p3-dots" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={i} aria-label={`${i} of ${total} done`}>
          {deck.map((x, k) => <i key={x.id} className={k < i ? "done" : k === i ? "now" : ""} />)}
        </div>
        {c ? (
          <>
            <button className={"p3-card" + (shown ? " shown" : "")} onClick={() => setShown(true)} aria-label={shown ? "Card with its answer" : "Card. Tap to see the answer."}>
              <small>{c.topic ?? ""}</small>
              <CardImage imageId={c.image_id} />
              <div className="p3-front"><Rich text={c.front} /></div>
              {shown ? <div className="p3-back"><Rich text={c.back} /></div> : <em>tap to see the answer</em>}
            </button>
            {shown ? <Grades card={c} onGrade={(r) => void grade(r)} disabled={busy} /> : <button className="pbtn go wide" onClick={() => setShown(true)}>Show answer</button>}
          </>
        ) : (
          <div className="empty">
            <span className="pserif">{total ? "Deck done" : "Nothing due"}</span>
            <button className="pbtn wide" style={{ marginTop: 14 }} onClick={() => history.back()}>Back to Study</button>
          </div>
        )}
      </div>
    </>
  );
}
