import type { StudyNow } from "../../lib/types";
import { MissionPath } from "../../study3/MissionPath";

const DATE = new Intl.DateTimeFormat("en-SG", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Singapore" });

/** Today: the strip (streak, next test, iPad), tonight's mission, and the card budget with the whole backlog shown. */
export function Today({ now, ipad, onStart, onResize }: { now: StudyNow; ipad: boolean; onStart: (minutes?: number) => void; onResize: (minutes: number) => void }) {
  const b = now.budget;
  return (
    <>
      <div className="pc-strip">
        <span>{DATE.format(new Date())}</span>
        <span>streak <em>{now.streak.days} day{now.streak.days === 1 ? "" : "s"}</em></span>
        {now.test && <span>{now.test.title} <em className="am">{now.test.days === 0 ? "today" : `${now.test.days} day${now.test.days === 1 ? "" : "s"}`}</em></span>}
        <span>iPad <em className={ipad ? "ne" : ""}>{ipad ? "connected" : "not seen lately"}</em></span>
      </div>
      <MissionPath now={now} device="desk" onStart={onStart} onResize={onResize} />
      <p className="pc-budget">New cards today: {b.new_today} / {b.new_limit} · reviews ~{b.review_minutes} min · {b.due} waiting{b.overdue ? `, ${b.overdue} overdue` : ""}</p>
    </>
  );
}
