/* Cyph waits small in the top-right corner of a notebook or board; a tap opens his panel. He never opens by himself:
   when he has something to say about the page, a dot shows on him instead. */
import { lazy, Suspense } from "react";

const Face = lazy(() => import("../../ui/CyphCanvas").then((m) => ({ default: m.CyphCanvas })));

export function CyphButton({ open, waiting, onToggle }: { open: boolean; waiting?: boolean; onToggle: () => void }) {
  if (open) return null;
  return (
    <button className="nbf-cyph" aria-label={waiting ? "Open Cyph (he has something to say)" : "Open Cyph"} onClick={() => onToggle()}>
      <Suspense fallback={<i className="nbf-cyph-ph" />}><Face fill={0.85} max={5} live={false} /></Suspense>
      {waiting && <i className="nbf-cyph-dot" />}
    </button>
  );
}
