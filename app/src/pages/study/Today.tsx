import { invalidate } from "../../lib/store";
import { budgetLine } from "../../lib/study3";
import { StuckCards } from "../../study3/StuckCards";
import type { StudyNow } from "../../lib/types";
import { MissionPath } from "../../study3/MissionPath";
import { RootBox } from "../../study3/RootBox";

const DATE = new Intl.DateTimeFormat("en-SG", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Singapore" });

/** Today: the strip (streak, next test, iPad), tonight's mission, the card budget, and any unanswered root checks. */
export function Today({ now, ipad, busy, onStart, onResize, onNotes }: { now: StudyNow; ipad: boolean; busy?: boolean; onStart: (minutes?: number) => void; onResize: (minutes: number) => void; onNotes?: () => void }) {
  const checks = (now.root_checks ?? []).slice(0, 3);
  return (
    <>
      <div className="pc-strip">
        <span>{DATE.format(new Date())}</span>
        <span>streak <em>{now.streak.days} day{now.streak.days === 1 ? "" : "s"}</em></span>
        {now.test && <span>{now.test.title} <em className="am">{now.test.days === 0 ? "today" : `${now.test.days} day${now.test.days === 1 ? "" : "s"}`}</em></span>}
        <span>iPad <em className={ipad ? "ne" : ""}>{ipad ? "connected" : "not seen lately"}</em></span>
      </div>
      <MissionPath now={now} device="desk" busy={busy} onStart={onStart} onResize={onResize} onNotes={onNotes} />
      <p className="pc-budget">{budgetLine(now.budget)}</p>
      <StuckCards />
      {checks.length > 0 && (
        <section className="s3-coming" aria-label="Coming up after">
          <p className="s3-coming-h">Coming up after</p>
          {checks.map((c) => <RootBox key={c.mistake_id} root={c} mid={c.mistake_id} onChange={() => invalidate("study")} />)}
        </section>
      )}
    </>
  );
}
