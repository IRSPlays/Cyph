import "./study3.css";
import { useEffect } from "react";
import { fmtInterval } from "../lib/study3";
import type { DueCard } from "../lib/types";

const GRADES = [[1, "Again"], [2, "Hard"], [3, "Good"], [4, "Easy"]] as const;

/** Four grades, each saying when the card comes back. Keys 1 to 4. */
export function Grades({ card, onGrade, disabled = false }: { card: DueCard; onGrade: (r: 1 | 2 | 3 | 4) => void; disabled?: boolean }) {
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (disabled || e.repeat || e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || ["INPUT", "TEXTAREA"].includes(t.tagName)))) return;
      const r = Number(e.key);
      if (r >= 1 && r <= 4) { e.preventDefault(); onGrade(r as 1 | 2 | 3 | 4); }
    };
    addEventListener("keydown", kd);
    return () => removeEventListener("keydown", kd);
  }, [onGrade, disabled]);
  return (
    <div className="s3-grades" role="group" aria-label="How well did you know it?">
      {GRADES.map(([r, label]) => (
        <button key={r} className={`s3-grade s3-g${r}`} disabled={disabled} onClick={() => onGrade(r)}>
          <b>{label}</b>
          <small>{card.next ? fmtInterval(card.next[String(r) as "1"]) : ""}</small>
          <kbd className="s3-kb">{r}</kbd>
        </button>
      ))}
    </div>
  );
}
