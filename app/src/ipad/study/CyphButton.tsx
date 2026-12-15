/* Cyph waits small in the top-right corner of a notebook or board; a tap opens his panel. He never opens by himself:
   when he has something to say about the page, a dot shows on him instead. */
import { lazy, Suspense, useEffect, useState } from "react";
import type { CyphEngine } from "../../face/engine";

const Face = lazy(() => import("../../ui/CyphCanvas").then((m) => ({ default: m.CyphCanvas })));

/** His face, wearing the mood he is given. */
function Moody({ mood }: { mood?: string }) {
  const [engine, setEngine] = useState<CyphEngine | null>(null);
  useEffect(() => { if (mood && mood !== "rest") engine?.setMood(mood, 8); }, [engine, mood]);
  return <Face fill={0.85} max={5} live={false} onEngine={setEngine} />;
}

export function CyphButton({ open, waiting, label, mood, expanded, onToggle }: { open: boolean; waiting?: boolean; label?: string; mood?: string; expanded?: boolean; onToggle: () => void }) {
  if (open) return null;
  return (
    <button className="nbf-cyph" aria-label={label ?? (waiting ? "Open Cyph (he has something to say)" : "Open Cyph")} aria-expanded={expanded} onClick={() => onToggle()}>
      <Suspense fallback={<i className="nbf-cyph-ph" />}><Moody mood={mood} /></Suspense>
      {waiting && <i className="nbf-cyph-dot" />}
    </button>
  );
}
