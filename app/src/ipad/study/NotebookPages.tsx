/* The exercise book's parts: its printed paper, and the page list that slides out from the left (docs/mockups/study3/
   notes-notebook-options.html, notebook 1). */
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { MARGIN_X, PAGE_H, PAGE_W, RULE } from "../../lib/ink";
import type { StudyPage, StudyPageRef } from "../../lib/types";
import { PageCanvas } from "../../study3/PageCanvas";
import { Icon } from "../kit";

const every = (max: number) => Array.from({ length: Math.floor((max - 1) / RULE) }, (_, i) => (i + 1) * RULE);

/** Drawn as one picture in page units, so lines keep their place and thickness at every zoom. The lines sit on RULE, where
 *  the PC and the server have them; nothing is printed over where older pages were written. */
export function BookPaper({ bg }: { bg: string }) {
  if (bg === "blank") return null;
  const rows = every(PAGE_H).map((y) => `M0 ${y}H${PAGE_W}`).join(""), cols = every(PAGE_W).map((x) => `M${x} 0V${PAGE_H}`).join("");
  return (
    <svg className="nbf-paper" viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} aria-hidden="true">
      {bg === "dots"
        ? every(PAGE_H).map((y) => <path key={y} d={`M${RULE} ${y}H${PAGE_W}`} stroke="#b9c9da" strokeWidth={4} strokeLinecap="round" strokeDasharray={`0 ${RULE}`} />)
        : <path d={bg === "grid" ? rows + cols : rows} stroke={bg === "grid" ? "#cfdeee" : "#a9c4e0"} strokeWidth={1.6} fill="none" />}
      {bg === "lined" && <>
        <path d={`M${MARGIN_X} 0V${PAGE_H}M${MARGIN_X + 6} 0V${PAGE_H}`} stroke="#e58a8a" strokeWidth={1.6} fill="none" />
        <g fill="#8fa3c0" fontFamily="DM Mono, monospace" fontSize={13}><text x={MARGIN_X + 18} y={20}>Topic</text><text x={790} y={20}>Date</text></g>
      </>}
    </svg>
  );
}

export function PagesButton({ n, of, open, onToggle }: { n: number; of: number; open: boolean; onToggle: () => void }) {
  return <button className="nbf-pgbtn" aria-expanded={open} aria-label={`page ${n} of ${of}, show all pages`} onClick={onToggle}><Icon k="study" size={15} />p{n} of {of}</button>;
}

/** One small page with its real writing, fetched when it scrolls into sight. */
function Mini({ id }: { id: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [page, setPage] = useState<StudyPage | null>(null);
  useEffect(() => {
    let live = true;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      api.studyPage(id).then((p) => live && setPage(p)).catch(() => undefined);       // the number alone still opens it
    });
    if (ref.current) io.observe(ref.current);
    return () => { live = false; io.disconnect(); };
  }, [id]);
  return <span className="nbf-mini" ref={ref}>{page && <PageCanvas strokes={page.strokes} background={page.background} imageId={page.image_id} width={150} paper="white" />}</span>;
}

export function PagesDrawer({ pages, cur, open, onPick, onAdd, onClose }: {
  pages: StudyPageRef[]; cur?: string; open: boolean; onPick: (id: string) => void; onAdd: () => void; onClose: () => void;
}) {
  const on = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) on.current?.scrollIntoView({ block: "center" }); }, [open]);
  if (!open) return null;
  return (
    <>
      <div className="nbf-pgscrim" onClick={onClose} />
      <nav className="nbf-pages" aria-label="Pages">
        {pages.map((p, i) => (
          <button key={p.id} ref={p.id === cur ? on : undefined} className={p.id === cur ? "on" : ""} aria-current={p.id === cur ? "page" : undefined} aria-label={`page ${i + 1}`} onClick={() => onPick(p.id)}>
            <Mini id={p.id} /><small>{i + 1}</small>
          </button>
        ))}
        <button className="add" onClick={onAdd}>+ New page</button>
      </nav>
    </>
  );
}
