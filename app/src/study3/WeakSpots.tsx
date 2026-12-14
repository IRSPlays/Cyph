import "./study3.css";
import { useState } from "react";
import { studyLibrary } from "../lib/resources";
import { useResource } from "../lib/store";
import type { LibSubject, LibTopic } from "../lib/types";

const weakest = (ts: LibTopic[], n: number) =>
  [...ts].filter((t) => t.cards || t.questions || t.notes || t.score !== null)
    .sort((a, b) => (a.score === null ? 50 : a.score) - (b.score === null ? 50 : b.score)).slice(0, n);

/** Weak spots per subject: the three weakest upper-sec topics, each with its score and a 10-question drill (and, where the
 *  device can take handwriting, `Blurt it`). Lower-sec topics stay hidden unless he asks, or one is flagged. */
export function WeakSpots({ onPractise, onBlurt, flagged = [] }: { onPractise: (topicId: string) => void; onBlurt?: (topicId: string) => void; flagged?: string[] }) {
  const res = useResource(studyLibrary());
  const [lower, setLower] = useState(false);
  if (res.error && !res.data) return <div className="s3-fail">Could not load your topics. <button className="s3-btn" onClick={() => void res.refresh()}>Retry</button></div>;
  if (!res.ready) return <div className="s3-dim">Loading topics…</div>;
  const subs = (res.data ?? []).filter((s) => s.topics.length);
  if (!subs.length) return <p className="s3-empty">No topics yet. Add notes and Cyph sorts them into the syllabus.</p>;
  return (
    <div className="s3-weak">
      {subs.map((s) => <Subject key={s.id} s={s} lower={lower} flagged={flagged} onPractise={onPractise} onBlurt={onBlurt} />)}
      <button className="s3-lower" aria-pressed={lower} onClick={() => setLower(!lower)}>{lower ? "Hide lower sec" : "Show lower sec"}</button>
    </div>
  );
}

function Subject({ s, lower, flagged, onPractise, onBlurt }: { s: LibSubject; lower: boolean; flagged: string[]; onPractise: (id: string) => void; onBlurt?: (id: string) => void }) {
  const upper = s.upper ?? s.topics;
  const low = (s.lower ?? []).filter((t) => lower || flagged.includes(t.id));
  const rows = [...weakest(upper, 3), ...weakest(low, lower ? 3 : 5)];
  if (!rows.length) return null;
  return (
    <div className="s3-card s3-sr">
      <h3 style={{ color: s.color }}>{s.name}</h3>
      <div className="s3-w">
        {rows.map((t) => (
          <div key={t.id} className={"s3-wt" + (onBlurt ? " two" : "")}>
            <span className="s3-wn">{t.name}{(s.lower ?? []).some((x) => x.id === t.id) && <small className="s3-dim"> lower sec</small>}</span>
            <span className="s3-bar" role="img" aria-label={t.score === null ? "not tested yet" : `${t.score} out of 100`}><i className={t.label === "weak" ? "s3-weakbar" : t.label === "okay" ? "s3-midbar" : ""} style={{ width: `${t.score ?? 0}%` }} /></span>
            <small className="s3-dim">{t.score === null ? "new" : t.score}</small>
            {onBlurt
              ? <span className="s3-wacts"><button className="s3-btn" onClick={() => onPractise(t.id)}>10 questions</button><button className="s3-btn" onClick={() => onBlurt(t.id)}>Blurt it</button></span>
              : <button className="s3-btn" onClick={() => onPractise(t.id)}>10 questions</button>}
          </div>
        ))}
      </div>
    </div>
  );
}
