import { budgetLine } from "../../lib/study3";
import type { StudyNow } from "../../lib/types";
import { MissionPath } from "../../study3/MissionPath";

const DATE = new Intl.DateTimeFormat("en-SG", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Singapore" });

/** Today: the strip (streak, next test, iPad), tonight's mission, and the card budget with the whole backlog shown. */
export function Today({ now, ipad, onStart, onResize, onNotes }: { now: StudyNow; ipad: boolean; onStart: (minutes?: number) => void; onResize: (minutes: number) => void; onNotes?: () => void }) {
  return (
    <>
      <div className="pc-strip">
        <span>{DATE.format(new Date())}</span>
        <span>streak <em>{now.streak.days} day{now.streak.days === 1 ? "" : "s"}</em></span>
        {now.test && <span>{now.test.title} <em className="am">{now.test.days === 0 ? "today" : `${now.test.days} day${now.test.days === 1 ? "" : "s"}`}</em></span>}
        <span>iPad <em className={ipad ? "ne" : ""}>{ipad ? "connected" : "not seen lately"}</em></span>
      </div>
      <MissionPath now={now} device="desk" onStart={onStart} onResize={onResize} onNotes={onNotes} />
      <p className="pc-budget">{budgetLine(now.budget)}</p>
    </>
  );
}
