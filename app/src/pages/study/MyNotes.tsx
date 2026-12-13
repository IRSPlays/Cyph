import { studyDrafts, studyMatches } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { InboxCard } from "../../study3/InboxCard";
import { TopicMatches } from "../../study3/TopicMatches";
import { Triage } from "../../study3/Triage";
import { Unfiled } from "../../study3/Unfiled";

/** My notes: the inbox one file at a time, then the drafts to sort, then what needs a topic and old topics to match.
 *  `sorting` opens the draft deck full width (from Cyph's "Sort cards" or the debrief receipt). */
export function MyNotes({ sorting, onSort }: { sorting: boolean; onSort: (on: boolean) => void }) {
  const drafts = useResource(studyDrafts());
  const matches = useResource(studyMatches());
  const n = drafts.data?.length ?? 0;
  if (sorting) return (
    <>
      <div className="pc-hd"><p>Keep the good ones, bin the rest</p><h2>Sort your <i>cards</i></h2></div>
      <Triage onDone={() => onSort(false)} />
    </>
  );
  return (
    <>
      <div className="pc-hd"><p>Slides, PDFs and Flow exports</p><h2>Your <i>notes</i></h2></div>
      <InboxCard showCyph={false} />
      <section className="pc-sec">
        <h3>Drafts</h3>
        {drafts.error && !drafts.data ? <div className="s3-fail">Could not load your drafts. <button className="s3-btn" onClick={() => void drafts.refresh()}>Retry</button></div>
          : n ? <div className="s3-row"><p>{n} card{n === 1 ? "" : "s"} Cyph drafted are waiting for you.</p><button className="s3-btn s3-main" onClick={() => onSort(true)}>Sort the {n} card{n === 1 ? "" : "s"}</button></div>
          : <p className="s3-dim">No drafts waiting.</p>}
      </section>
      <section className="pc-sec"><h3>Needs a topic</h3><Unfiled /></section>
      {(matches.data?.length ?? 0) > 0 && <section className="pc-sec"><h3>Match old topics</h3><TopicMatches /></section>}
    </>
  );
}
