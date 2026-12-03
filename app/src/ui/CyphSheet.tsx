import { useState } from "react";
import { CyphPanel, type CyphPanelProps } from "./CyphPanel";

/* Phone: Cyph as a bottom sheet, opened from a floating ASK button (or a button elsewhere that calls `open`). */
export function CyphSheet({ open, onClose, ...ctx }: { open: boolean; onClose: () => void } & Omit<CyphPanelProps, "big" | "onClose">) {
  if (!open) return null;
  return (
    <div className="cp-sheet" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <CyphPanel {...ctx} onClose={onClose} />
    </div>
  );
}

/** the floating button + its sheet, for screens that just want "ask Cyph" */
export function CyphFab(ctx: Omit<CyphPanelProps, "big" | "onClose">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {!open && <button className="cp-fab" onClick={() => setOpen(true)} aria-label="Ask Cyph"><i>?</i>ASK CYPH</button>}
      <CyphSheet open={open} onClose={() => setOpen(false)} {...ctx} />
    </>
  );
}
