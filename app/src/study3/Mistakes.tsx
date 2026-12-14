import "./study3.css";
import { useState } from "react";
import { patternLine, spark } from "../lib/mistakes";
import { studyMistakes } from "../lib/resources";
import { useResource } from "../lib/store";
import { Rich } from "../ui/Rich";
import { MistakeLesson } from "./MistakeLesson";

/** The mistake notebook under Weak spots (spec 3.5): his slips grouped into patterns across subjects, each with its
 *  8-week trend, a real example, a 3-question fix-it drill and a lesson. Still-happening patterns come first. */
export function Mistakes({ onDrill, onPractise, subject, lessonClass }: { onDrill: (patternId: string) => void; onPractise?: (topicId: string) => void; subject?: string; lessonClass?: string }) {
  const res = useResource(studyMistakes(subject));
  const [lesson, setLesson] = useState<string | null>(null);
  if (res.error && !res.data) return <div className="s3-fail">Could not load your mistakes. <button className="s3-btn" onClick={() => void res.refresh()}>Retry</button></div>;
  if (!res.ready) return <div className="s3-dim">Loading your mistakes…</div>;
  const pats = res.data?.patterns ?? [];
  return (
    <section className="s3-mist" id="s3-mistakes" aria-label="Your mistakes, by pattern">
      <h3 className="s3-mist-h">Your mistakes, by pattern</h3>
      {!pats.length && <p className="s3-dim">No mistakes saved yet. Get one wrong and I'll start a pattern.</p>}
      {pats.map((p) => (
        <article key={p.id} className={"s3-mcard" + (p.trend === "fading" ? " s3-fading" : "")}>
          <div className="s3-mtop">
            <div>
              <b className="s3-mname">{p.name}</b>
              {p.label && p.label !== p.name && <span className="s3-dim"> · {p.label}</span>}
              <div className="s3-row s3-mtags">{p.subjects.map((s) => <span key={s} className="s3-chip">{s}</span>)}</div>
            </div>
            <div className="s3-spark" role="img" aria-label={`last 8 weeks: ${p.weeks.join(", ")}`}>
              {spark(p).map((b, i) => <i key={i} style={{ height: `${Math.round(b.h * 100)}%`, background: b.color }} />)}
            </div>
          </div>
          <p className="s3-mline">{patternLine(p)}</p>
          {(p.example.his || p.example.right) && (
            <p className="s3-mex"><s><Rich inline text={p.example.his} /></s> <span aria-hidden="true">→</span> <span className="s3-mright"><Rich inline text={p.example.right} /></span></p>
          )}
          <div className="s3-row">
            <button className={"s3-btn" + (p.drill.state === "done" ? "" : " s3-main")} onClick={() => onDrill(p.id)}>
              {p.drill.state === "done" ? "Drill done" : "3-question fix-it drill"}
            </button>
            {p.example.mistake && <button className="s3-link" onClick={() => setLesson(p.example.mistake)}>Explain it</button>}
          </div>
        </article>
      ))}
      {lesson && <MistakeLesson mid={lesson} className={lessonClass} onPractise={onPractise} onClose={() => setLesson(null)} />}
    </section>
  );
}
