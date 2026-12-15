/* The board's chrome, in the notebook's look (notebook.css .nb-pal, docs/mockups/study3/board.html .pal and .zoom): the
   white vertical palette on the right edge and the zoom pill bottom left. */
import { COLORS } from "../../lib/ink";
import { Icon } from "../kit";
import type { BoardTool } from "./BoardCanvas";
import { ink } from "./Ink";
import { RulerButton } from "./RulerOn";

const NIBS: [BoardTool, number, string][] = [["pen", 3, "Pen"], ["pen", 6, "Marker"], ["hl", 3, "Highlighter"]];
export const BOARD_COLORS = [COLORS[0], COLORS[3], COLORS[2], COLORS[4]];
const PLACERS: [BoardTool, string, string][] = [["select", "Select", "hand"], ["sticky", "Sticky note", "sticky"], ["shape", "Box", "rect"], ["text", "Text", "text"]];

export function BoardPalette({ tool, width, color, canUndo, canRedo, selected, ruler, onTool, onColor, onUndo, onRedo, onDelete }: {
  tool: BoardTool; width: number; color: string; canUndo: boolean; canRedo: boolean; selected: boolean;
  ruler?: { on: boolean; toggle: () => void };
  onTool: (t: BoardTool, width?: number) => void; onColor: (c: string) => void; onUndo: () => void; onRedo: () => void; onDelete: () => void;
}) {
  return (
    <div className="nb-pal" role="toolbar" aria-label="pens" aria-orientation="vertical">
      {NIBS.map(([t, w, name]) => {
        const on = tool === t && (t !== "pen" || width === w);
        return <button key={name} className={"nb-nib" + (t === "hl" ? " hl" : "") + (on ? " on" : "")} aria-label={name} aria-pressed={on} title={name}
          style={{ "--c": ink(color) } as React.CSSProperties} onClick={() => onTool(t, w)} />;
      })}
      {BOARD_COLORS.map((c) => <button key={c} className={"nb-col" + (color === c ? " on" : "")} aria-label={"colour " + ink(c)} aria-pressed={color === c}
        style={{ "--c": ink(c) } as React.CSSProperties} onClick={() => onColor(c)} />)}
      <button className={"nb-tl" + (tool === "erase" ? " on" : "")} aria-label="Eraser" title="Eraser" aria-pressed={tool === "erase"} onClick={() => onTool("erase")}><Icon k="erase" size={18} /></button>
      <button className={"nb-tl" + (tool === "lasso" ? " on" : "")} aria-label="Lasso" title="Lasso" aria-pressed={tool === "lasso"} onClick={() => onTool("lasso")}><Icon k="lasso" size={18} /></button>
      {ruler && <RulerButton {...ruler} />}
      {PLACERS.map(([t, name, icon]) => (
        <button key={t} className={"nb-tl" + (tool === t ? " on" : "")} aria-label={name} title={name} aria-pressed={tool === t} onClick={() => onTool(t)}><Icon k={icon} size={18} /></button>
      ))}
      <button className="nb-tl" aria-label="undo" disabled={!canUndo} onClick={onUndo}><Icon k="undo" size={17} /></button>
      <button className="nb-tl" aria-label="redo" disabled={!canRedo} onClick={onRedo}><Icon k="redo" size={17} /></button>
      {selected && <button className="nb-del" onClick={onDelete}>Delete</button>}
    </div>
  );
}

/** What can be done with what the lasso holds; `ink` is how many of them are pen strokes. */
export function LassoBar({ ink: strokes, reading, onColor, onText, onDelete }: { ink: number; reading: boolean; onColor: (c: string) => void; onText: () => void; onDelete: () => void }) {
  return (
    <div className="bdf-lb" role="toolbar" aria-label="what you circled">
      {strokes > 0 && BOARD_COLORS.map((c) => <button key={c} className="nb-col" aria-label={"make it " + ink(c)} disabled={reading} style={{ "--c": ink(c) } as React.CSSProperties} onClick={() => onColor(c)} />)}
      {strokes > 0 && <button className="bdf-lbt" disabled={reading} onClick={onText}>{reading ? "Reading…" : "Turn into text"}</button>}
      <button className="bdf-lbt del" disabled={reading} onClick={onDelete}>Delete</button>
    </div>
  );
}

/** How far in you are; a tap shows the whole board, and another goes to 100%. */
export function ZoomPill({ zoom, onReset }: { zoom: number; onReset: () => void }) {
  return <button className="nbf-zoom" aria-label={`Zoom ${Math.round(zoom * 100)}%, tap to see the whole board or 100%`} onClick={onReset}>{Math.round(zoom * 100)}%</button>;
}
