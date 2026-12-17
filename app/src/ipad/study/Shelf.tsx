/* The shelf: every notebook (or board) he owns, grouped by subject and then by topic, the topic being the chapter.
   A notebook looks like a little paper notebook with its subject's colour on the spine; a board like a dotted canvas.
   Tapping one opens it; "…" renames it, moves it to another subject or topic, or deletes it. */
import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { boardPreview, studyBoards, studyNotebooks, studyTopics } from "../../lib/resources";
import { ago, shelfGroups, type ShelfGroup, type ShelfItem, type ShelfSubject } from "../../lib/shelf";
import { invalidate, useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import { errText, Sheet, useTwice } from "../kit";
import "./shelf.css";

export type ShelfKind = "notebook" | "board";
type Row = ShelfItem & { pages?: number | unknown[]; items?: number | unknown[] };
const WORD: Record<ShelfKind, [string, string]> = { notebook: ["notebook", "notebooks"], board: ["board", "boards"] };
const count = (v?: number | unknown[]) => (Array.isArray(v) ? v.length : v ?? 0);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** What the shelf shows, from groups made by shelfGroups. Pure, so it renders in tests without a server. */
export function ShelfView<T extends Row>({ kind, groups, now, onOpen, onEdit, onNew, cover }: {
  kind: ShelfKind; groups: ShelfGroup<T>[]; now?: Date;
  onOpen: (id: string) => void; onEdit: (it: T) => void; onNew: (subject?: string, topic?: string) => void;
  /** each item's cover; the drawn one when not given */ cover?: (it: T) => React.ReactNode;
}) {
  const [one, many] = WORD[kind];
  if (!groups.length) return (
    <div className="shf-empty">
      <div className={"shf-cover " + kind} aria-hidden="true"><b /></div>
      <h3>No {many} yet</h3>
      <p>{kind === "notebook" ? "Start one for a topic you're learning. Everything you write in it gets checked by Cyph." : "Boards are for mapping a topic out: stickies, boxes, arrows and ink."}</p>
      <button className="ip-chip go" onClick={() => onNew()}>New {one}</button>
    </div>
  );
  return (
    <div className={"shf " + kind}>
      {groups.map((g, gi) => (
        <section key={g.subject?.id ?? "none"} className="shf-subj" style={{ "--c": g.subject?.color ?? "var(--dim)", "--i": gi } as React.CSSProperties}>
          <header><i /><h3>{g.subject?.name ?? "No subject"}</h3><small>{plural(g.count, one)}</small></header>
          {g.topics.map((t) => (
            <div key={t.id || "none"} className="shf-topic">
              <h4 className={t.id ? "" : "none"}>{t.id ? t.name : "No topic yet"}</h4>
              <div className="shf-row">
                {t.items.map((it) => {
                  const n = count(kind === "notebook" ? it.pages : it.items);
                  return (
                    <div key={it.id} className="shf-item">
                      <button className="shf-open" aria-label={`Open ${it.title}`} onClick={() => onOpen(it.id)}>
                        {cover ? cover(it) : <span className={"shf-cover " + kind} aria-hidden="true"><b /><em>{it.title}</em></span>}
                        <span className="shf-name">{it.title}</span>
                        <small>{plural(n, kind === "notebook" ? "page" : "item")}{it.updated ? ` · ${ago(it.updated, now)}` : ""}</small>
                      </button>
                      <button className="shf-more" aria-label={`Rename or move ${it.title}`} onClick={() => onEdit(it)}>⋯</button>
                    </div>
                  );
                })}
                {g.subject && (
                  <button className="shf-new" aria-label={`New ${one} in ${t.id ? t.name : g.subject.name}`} onClick={() => onNew(g.subject!.id, t.id || undefined)}>
                    <span>+</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** A board's card: a picture of what is really on it (his ask, 18 Dec 2026); the drawn canvas while it loads or when empty. */
export function BoardCover({ title, src }: { title: string; src: string }) {
  if (!src) return <span className="shf-cover board" aria-hidden="true"><b /><em>{title}</em></span>;
  return <span className="shf-cover board pic" aria-hidden="true"><img src={src} alt="" loading="lazy" decoding="async" draggable={false} /></span>;
}

function LiveBoardCover({ it }: { it: Row }) {
  const pic = useResource(boardPreview(it.id, `${it.updated ?? ""}:${count(it.items)}`));
  return <BoardCover title={it.title} src={pic.data ?? ""} />;
}

/** The shelf with its data: lists from the server, filtered to one subject when the pills pick one. */
export function Shelf({ kind, subject, subjects, onOpen }: {
  kind: ShelfKind; subject?: string; subjects: ShelfSubject[]; onOpen: (id: string) => void;
}) {
  const nbs = useResource(studyNotebooks());
  const bds = useResource(studyBoards());
  const res = kind === "notebook" ? nbs : bds;
  const groups = useMemo(() => shelfGroups((res.data ?? []) as Row[], subjects, subject), [res.data, subjects, subject]);
  const [sheet, setSheet] = useState<{ edit?: Row; subject?: string; topic?: string } | null>(null);
  const [one, many] = WORD[kind];
  return (
    <>
      <div className="shf-bar">
        <p className="ip-small">{res.data ? `${plural((res.data ?? []).filter((x) => !subject || x.subject_id === subject).length, one)}, by topic` : ""}</p>
        <span className="ip-sp" />
        <button className="ip-chip go sm" onClick={() => setSheet({ subject })}>New {one}</button>
      </div>
      {res.error && !res.data && <div className="ip-err">Could not load your {many}. <button className="ip-chip sm" onClick={() => void res.refresh()}>Try again</button></div>}
      {!res.data && !res.error && <div className="shf-skel" aria-label="Loading"><i /><i /><i /></div>}
      {res.data && <ShelfView kind={kind} groups={groups} onOpen={onOpen} onEdit={(it) => setSheet({ edit: it })} onNew={(s, t) => setSheet({ subject: s ?? subject, topic: t })}
        cover={kind === "board" ? (it) => <LiveBoardCover it={it} /> : undefined} />}
      {sheet && <ShelfSheet kind={kind} subjects={subjects} {...sheet} onClose={() => setSheet(null)} onMade={(id) => { setSheet(null); onOpen(id); }} />}
    </>
  );
}

/** New, or rename / move / delete: subject, topic (one of the subject's, or a new name) and his own name for it. */
function ShelfSheet({ kind, subjects, edit, subject, topic, onClose, onMade }: {
  kind: ShelfKind; subjects: ShelfSubject[]; edit?: Row; subject?: string; topic?: string;
  onClose: () => void; onMade: (id: string) => void;
}) {
  const [one] = WORD[kind];
  const [subj, setSubj] = useState(edit?.subject_id ?? subject ?? subjects[0]?.id ?? "");
  const topics = useResource(studyTopics(subj || undefined));
  const mine = (topics.data?.topics ?? []).filter((t) => t.subject_id === subj);
  const [tid, setTid] = useState(edit ? edit.topic_id ?? "" : topic ?? "");
  const [fresh, setFresh] = useState("");
  const [name, setName] = useState(edit?.title ?? "");
  const [busy, setBusy] = useState(false);
  const [armed, twice] = useTwice();
  useEffect(() => { if (edit ? subj !== edit.subject_id : subj !== subject) setTid(""); }, [subj]); // eslint-disable-line react-hooks/exhaustive-deps
  const topicRef = tid === "+" ? fresh.trim() : tid;
  const ok = !!name.trim() && !!subj && !(tid === "+" && !fresh.trim()) && !busy;

  const save = async () => {
    setBusy(true);
    try {
      if (edit) {
        const e = { title: name.trim(), subject: subj, topic: topicRef };
        if (kind === "notebook") await api.studyEditNotebook(edit.id, e); else await api.studyEditBoard(edit.id, e);
        toast(`${name.trim()} saved.`);
        invalidate("study");
        onClose();
      } else {
        const made = kind === "notebook" ? await api.studyAddNotebook(name.trim(), subj, topicRef) : await api.studyAddBoard(name.trim(), subj, topicRef);
        invalidate("study");
        onMade(made.id);
      }
    } catch (e) { toast(errText(e)); setBusy(false); }
  };
  const remove = () => twice("del", async () => {
    if (!edit) return;
    try {
      if (kind === "notebook") await api.studyDeleteNotebook(edit.id); else await api.studyDeleteBoard(edit.id);
      toast(`${edit.title} deleted.`);
      invalidate("study");
      onClose();
    } catch (e) { toast(errText(e)); }
  });

  return (
    <Sheet onClose={onClose} center>
      <h3>{edit ? `Rename or move` : `New ${one}`}</h3>
      <div className="shf-form">
        <label>Subject
          <select className="ip-in" value={subj} onChange={(e) => setSubj(e.target.value)}>
            {!subjects.length && <option value="">Add a subject first</option>}
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <label>Topic
          <select className="ip-in" value={tid} onChange={(e) => setTid(e.target.value)} disabled={!subj}>
            <option value="">No topic yet</option>
            {mine.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            <option value="+">New topic…</option>
          </select>
        </label>
        {tid === "+" && <input className="ip-in" autoFocus placeholder="e.g. Mole concept" maxLength={80} value={fresh} onChange={(e) => setFresh(e.target.value)} />}
        <label>Name
          <input className="ip-in" autoFocus={!edit && tid !== "+"} placeholder={kind === "notebook" ? "e.g. Moles practice" : "e.g. Bonding map"} maxLength={80}
            value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ok && void save()} />
        </label>
      </div>
      <div className="ip-row2" style={{ marginTop: 16 }}>
        {edit && <button className={"ip-chip" + (armed === "del" ? " danger" : "")} onClick={remove}>{armed === "del" ? "Tap again to delete" : "Delete"}</button>}
        <span className="ip-sp" />
        <button className="ip-chip" onClick={onClose}>Cancel</button>
        <button className="ip-chip go" disabled={!ok} onClick={() => void save()}>{edit ? "Save" : `Make ${one}`}</button>
      </div>
    </Sheet>
  );
}
