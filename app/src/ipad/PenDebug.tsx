/* Pencil diagnostics (Settings → Pencil diagnostics): a small log in the corner of every stroke Safari cut short and
   every touch the app dropped, so a glitch on the real iPad leaves evidence instead of a guess. */
import { useSyncExternalStore } from "react";
import { onPenLog, penEvents, type PenEvent } from "../lib/pencil";

const time = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour12: false, timeZone: "Asia/Singapore" });

export function PenDebugView({ events }: { events: PenEvent[] }) {
  return (
    <div className="ip-pendbg" aria-live="polite">
      <b>Pencil diagnostics</b>
      {!events.length && <p>No cut strokes yet. Write with your palm down and watch here.</p>}
      {[...events].reverse().slice(0, 8).map((e, i) => <p key={i}><i>{time(e.t)}</i> {e.kind} · {e.type} · {e.note}</p>)}
    </div>
  );
}

let snap = penEvents();
const sub = (l: () => void) => onPenLog(() => { snap = penEvents(); l(); });
export function PenDebug() {
  const events = useSyncExternalStore(sub, () => snap);
  return <PenDebugView events={events} />;
}
