/* One of Cyph's notes on a board: his words with real maths, an X, and "Fixed, next" when it is about a mistake. It is only
   as big as what it says: measureNote asks the screen, so the line and the free space around it fit what is drawn. */
import { isFind } from "../../lib/boardNotes";
import { renderRich } from "../../lib/rich";
import type { BoardItem } from "../../lib/types";
import { Icon, Rich } from "../kit";

export function CyphNote({ item, onFixed, onRemove }: { item: BoardItem; onFixed: (id: string) => void; onRemove: (id: string) => void }) {
  const stop = (e: React.PointerEvent) => e.stopPropagation();      // a tap on a button is never ink, whatever pen is out
  return (
    <>
      <button className="bcn-x" aria-label="Delete this note" onPointerDown={stop} onClick={() => onRemove(item.id)}><Icon k="x" size={16} /></button>
      <Rich className="bcn-t" text={String(item.data.text ?? "")} />
      {isFind(item) && <button className="bcn-ok" onPointerDown={stop} onClick={() => onFixed(item.id)}>Fixed, next</button>}
    </>
  );
}

/** How big the screen draws a note with these words, in board units. */
export function measureNote(text: string, find: boolean): { w: number; h: number } | undefined {
  const el = document.createElement("div");
  el.className = "bdf-item bdf-k-sticky cyph bcn-try";
  el.innerHTML = `<div class="bcn-t">${renderRich(text)}</div>` + (find ? '<button class="bcn-ok">Fixed, next</button>' : "");
  (document.querySelector(".bdf") ?? document.body).append(el);
  const w = Math.ceil(el.offsetWidth), h = Math.ceil(el.offsetHeight);
  el.remove();
  return w && h ? { w: w + 1, h } : undefined;
}
