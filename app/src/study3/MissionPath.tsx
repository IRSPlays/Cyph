import "./study3.css";
import { missionCopy, notesStep, phoneNowAndLater } from "../lib/study3";
import type { MissionStep, StudyNow } from "../lib/types";

const last7 = (today: string) => Array.from({ length: 7 }, (_, i) => { const d = new Date(today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - (6 - i)); return d.toISOString().slice(0, 10); });
const sgToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

const WHERE: Record<MissionStep["device"], string> = { any: "", desk: "iPad + PC", ipad: "iPad" };

/** Today's hero: tonight's mission as a path of up to three steps, one START, the goal ring and the streak. Today's notes
 *  come first when there are any (not a session step: START still starts the session); `onNotes` opens them. */
export function MissionPath({ now, onStart, onResize, device, onNotes, busy = false }: {
  now: StudyNow; onStart: (minutes?: number) => void; onResize: (minutes: number) => void; device: "desk" | "phone"; onNotes?: () => void; busy?: boolean;
}) {
  const notes = notesStep(now.notes);
  const c = missionCopy(now);
  const [lead, tail] = c.title.includes(", ") ? c.title.split(/, (.*)/s) : [c.title, ""];
  const split = device === "phone" ? phoneNowAndLater(notes ? [notes, ...now.steps] : now.steps) : { now: now.steps, later: [] as MissionStep[] };
  const shown = split.now.slice(0, 3);
  const next = shown[0] ?? now.steps[0];
  return (
    <section className="s3-mission" aria-label="Tonight's mission">
      <div className="s3-hd">
        <h2>{lead}{tail && <>, <i>{tail}</i></>}</h2>
      </div>
      <div className="s3-top">
        <div className="s3-card s3-next">
          {c.empty ? (
            <p className="s3-empty">{c.empty}</p>
          ) : (
            <>
              <p className="s3-dim">Next up</p>
              <h3>{next?.label ?? "Your mission"}</h3>
              {c.why && <p className="s3-why">{c.why}</p>}
              {c.cta && (
                <div className="s3-row">
                  <button className="s3-go" disabled={busy} onClick={() => onStart()}>{busy ? "Getting it ready…" : c.cta}</button>
                  {next && <span className="s3-dim">{next.min} min first</span>}
                </div>
              )}
            </>
          )}
        </div>
        <Progress now={now} />
      </div>
      {device === "desk" && notes && (
        <div className="s3-notestep">
          <span><b>{notes.label}</b><small>{notes.sub}</small></span>
          {onNotes && <button className="s3-btn" onClick={onNotes}>Open my notes</button>}
        </div>
      )}
      {shown.length > 0 && (
        <ol className="s3-path">
          {shown.map((s, i) => (
            <li key={i} className={i === 0 ? "s3-now" : ""}>
              <span className="s3-n" aria-hidden>{i + 1}</span>
              <span><b>{s.label}</b>{s.sub && <small>{s.sub}</small>}</span>
              <em>{s.min} min</em>
            </li>
          ))}
        </ol>
      )}
      {split.later.length > 0 && (
        <div className="s3-later">
          <p className="s3-dim">Then, tonight</p>
          <ul>{split.later.map((s, i) => <li key={i}><b>{s.label}</b> <em>{device === "phone" ? WHERE[s.device] : `${s.min} min at the desk`}</em></li>)}</ul>
        </div>
      )}
      {c.cta && now.state === "ready" && now.minutes > 10 && (
        <p className="s3-short">Short on time? <button onClick={() => onResize(10)}>Do 10 minutes instead</button></p>
      )}
    </section>
  );
}

function Progress({ now }: { now: StudyNow }) {
  const g = now.goal ?? { done: 0, target: 0, met: false };
  const frac = g.target ? Math.min(1, g.done / g.target) : 0;
  const R = 34, L = 2 * Math.PI * R;
  const frozen = new Set(now.streak?.frozen ?? []);
  return (
    <div className="s3-card s3-prog">
      <div className="s3-ring" role="img" aria-label={`${g.done} of ${g.target} today`}>
        <svg viewBox="0 0 80 80"><circle cx="40" cy="40" r={R} className="s3-ring-bg" /><circle cx="40" cy="40" r={R} className={"s3-ring-fg" + (g.met ? " s3-met" : "")} strokeDasharray={`${frac * L} ${L}`} /></svg>
        <span><b>{g.done} / {g.target}</b><small>today</small></span>
      </div>
      <div className="s3-streak">
        <b>{now.streak?.days ?? 0} day streak</b>
        <div className="s3-days" aria-hidden>
          {last7(sgToday()).map((d) => <i key={d} className={frozen.has(d) ? "s3-frozen" : ""}>{frozen.has(d) ? "❄" : ""}</i>)}
        </div>
        {frozen.size > 0 && <small className="s3-dim">❄ a freeze kept it going</small>}
      </div>
    </div>
  );
}
