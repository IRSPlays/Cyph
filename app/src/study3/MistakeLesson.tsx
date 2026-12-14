import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Lesson } from "../lib/lesson";
import { Explainer } from "../ui/Explainer";

const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);

/** "Explain it" after a wrong line: what he did, why it is wrong, the idea, then a worked example, from his own notes. */
/** `className` lets the iPad show it in its own sheet style; the PC uses the default overlay. */
export function MistakeLesson({ mid, onClose, onFix, onPractise, fixLabel = "Fix the line", className = "s3-mlesson" }: { mid: string; onClose: () => void; onFix?: () => void; onPractise?: (topicId: string) => void; fixLabel?: string; className?: string }) {
  const [lesson, setLesson] = useState<(Lesson & { source: string }) | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => { setErr(""); setLesson(null); api.studyMistakeLesson(mid).then(setLesson, (e) => setErr(errText(e))); }, [mid]);
  useEffect(load, [load]);
  useEffect(() => {
    const kd = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", kd); return () => removeEventListener("keydown", kd);
  }, [onClose]);
  return (
    <div className={className} role="dialog" aria-label="Why that line is wrong">
      {err ? <div className="s3-fail">{err} <button className="s3-btn" onClick={load}>Retry</button></div>
        : !lesson ? <p className="s3-dim">Cyph is drawing it out…</p>
        : <>
          <Explainer lesson={lesson} />
          {onPractise && lesson.scenes.find((s) => s.action)?.action && (() => {
            const act = lesson.scenes.find((s) => s.action)!.action!;
            return (
              <div className="s3-row">
                <button className="s3-btn s3-main" onClick={() => { onPractise(act.id); onClose(); }}>{act.label}</button>
              </div>
            );
          })()}
          {lesson.source && <p className="s3-dim">From: {lesson.source}</p>}
        </>}
      <div className="s3-row pc-gap">
        {onFix && <button className="s3-btn s3-main" onClick={onFix}>{fixLabel}</button>}
        <button className="s3-btn" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
