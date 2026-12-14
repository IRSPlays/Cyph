/* A written question opens here the first time: the question big, and the two ways to answer it. After that it opens
   the way he went last time, and the board or the typing view has a switch to the other way. */
import { Rich } from "../kit";

export function QuestionPick({ text, marks, head, figure, onPick }: {
  text: string; marks: number; head?: React.ReactNode; figure?: React.ReactNode; onPick: (how: "board" | "type") => void;
}) {
  return (
    <div className="ip-card ip-scroll ip-rise">
      <div className="ip-qpick">
        {head}
        {figure}
        <div className="ip-qtext"><Rich text={text} /></div>
        <div className="ip-qways">
          <button className="go" onClick={() => onPick("board")}>
            <b>Write it out</b>
            <small>A whole board for your working{marks > 1 ? `, ${marks} marks of it` : ""}. The question stays on the right.</small>
          </button>
          <button onClick={() => onPick("type")}>
            <b>Type it</b>
            <small>Type your answer, or add a photo of paper working.</small>
          </button>
        </div>
        <p className="ip-small">Next time it opens the way you pick now. You can switch at any point.</p>
      </div>
    </div>
  );
}
