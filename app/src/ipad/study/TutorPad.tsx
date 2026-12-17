/* The Tutor on the iPad (docs/mockups/study3/tutor.html): his questions on the left, the chat in the middle, his working
   with each line marked on the right. Working can also be written here with the Pencil, or taken from a notebook page. */
import "./shelf.css";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { PAGE_H, PAGE_W } from "../../lib/ink";
import { MAX_PICS } from "../../lib/pics";
import { studyNotebooks, studyPageRes, tutorThread } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import { addPics, draftOf, setDraft, useDraft } from "../../lib/tutor";
import type { BoardItem, Pic, StudyNotebook, StudyPageRef, StudySubject } from "../../lib/types";
import { PageCanvas } from "../../study3/PageCanvas";
import { ChatMenu, Conversation, Ico, Threads, Working } from "../../study3/Tutor";
import { errText, holdFullBoard, Sheet, usePortrait } from "../kit";
import { paint } from "./Ink";
import { boardJpeg, QuestionBoard } from "./QuestionBoard";

const pic = (data: string): Pic => ({ mime: "image/jpeg", data, url: `data:image/jpeg;base64,${data}` });
const load = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("That page didn't load.")); i.src = src; });

/** A notebook page as a photo: its paper or its scan, with his ink on top. */
async function pagePic(p: StudyPageRef): Promise<Pic> {
  const page = await api.studyPage(p.id), cv = document.createElement("canvas"), k = 1.2, ctx = cv.getContext("2d");
  if (!ctx) throw new Error("That page didn't load.");
  cv.width = PAGE_W * k; cv.height = Math.round(PAGE_H * k);
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
  if (page.image_id) {
    const f = await api.studyFile(page.image_id), im = await load(`data:${f.mime};base64,${f.data}`), s = Math.min(cv.width / im.naturalWidth, cv.height / im.naturalHeight);
    ctx.drawImage(im, (cv.width - im.naturalWidth * s) / 2, 0, im.naturalWidth * s, im.naturalHeight * s);
  }
  ctx.setTransform(k, 0, 0, k, 0, 0);
  paint(ctx, PAGE_W, PAGE_H, page.strokes, new Set(), null, undefined, undefined, true);
  return pic(cv.toDataURL("image/jpeg", 0.85).split(",")[1]);
}

function Thumb({ p, n, onPick }: { p: StudyPageRef; n: number; onPick: () => void }) {
  const page = useResource(studyPageRes(p.id));
  return <button onClick={onPick} aria-label={`Page ${n}`}><PageCanvas strokes={page.data?.strokes ?? []} background={p.background} width={130} paper="white" imageId={p.image_id} />Page {n}</button>;
}

function FromNotebook({ onClose, onPic }: { onClose: () => void; onPic: (p: Pic) => void }) {
  const l = useResource(studyNotebooks()), [nb, setNb] = useState<StudyNotebook | null>(null), [busy, setBusy] = useState(false);
  const take = async (p: StudyPageRef) => { if (busy) return; setBusy(true); try { onPic(await pagePic(p)); } catch (e) { toast(errText(e)); } finally { setBusy(false); } };
  return (
    <Sheet onClose={onClose} center>
      <div className="ip-row2" style={{ marginBottom: 12 }}>{nb && <button className="ip-chip sm" onClick={() => setNb(null)}>‹ Notebooks</button>}<h3>{nb ? nb.title : "Which notebook?"}</h3>{busy && <span className="ip-spin" />}</div>
      {l.error && !l.data && <p className="ip-err">Your notebooks didn't load. <button className="ip-chip sm" onClick={() => void l.refresh()}>Try again</button></p>}
      {!l.data && !l.error && <span className="ip-spin" />}
      {l.data && !l.data.length && <p className="ip-small">You have no notebooks yet.</p>}
      {nb
        ? <div className="tt-nb">{[...nb.pages].reverse().map((p) => <Thumb key={p.id} p={p} n={p.idx + 1} onPick={() => void take(p)} />)}</div>
        : <div className="tt-list" style={{ maxHeight: "56vh", overflow: "auto" }}>{(l.data ?? []).map((b) => <button key={b.id} className="tt-it" onClick={() => setNb(b)}><span>{b.title}</span><small>{b.pages.length} page{b.pages.length === 1 ? "" : "s"}</small></button>)}</div>}
    </Sheet>
  );
}

/** "Write it with the Pencil" and "From my notebook": both put a picture of his working into the message he is writing. */
export function AddWorking({ chat, small, onAdded }: { chat: string | null; small?: boolean; onAdded?: () => void }) {
  const [open, setOpen] = useState<"" | "pen" | "book">(""), key = chat ?? "new", items = useDraft(key).ink ?? [];
  const setItems = useCallback((f: (prev: BoardItem[]) => BoardItem[]) => setDraft(key, { ink: f(draftOf(key).ink ?? []) }), [key]);
  const add = (p: Pic) => {
    if (!addPics(key, [p])) { toast(`I can read ${MAX_PICS} photos at a time. Take one out first.`); return false; }
    setOpen(""); onAdded?.();
    return true;
  };
  const use = () => { const j = boardJpeg(items); if (!j) return toast("There's nothing on the board yet."); if (add(pic(j))) setItems(() => []); };
  const b = small ? "tt-ib" : "tt-btn";
  return (
    <>
      <button type="button" className={b} aria-label="Write it with the Pencil" onClick={() => setOpen("pen")}><Ico k="pen" s={small ? 20 : 18} />{!small && " Write it with the Pencil"}</button>
      <button type="button" className={b} aria-label="From my notebook" onClick={() => setOpen("book")}><Ico k="book" s={small ? 20 : 18} />{!small && " From my notebook"}</button>
      {open === "book" && <FromNotebook onClose={() => setOpen("")} onPic={add} />}
      {open === "pen" && (
        <QuestionBoard items={items} setItems={setItems} title="Your working" label="Write your working" back="Tutor" done={false} onBack={() => setOpen("")} onType={() => setOpen("")}>
          <p>Write the question, then what you've done so far. Stop where you're stuck.</p>
          <button className="nbf-btn go" style={{ marginTop: 14 }} disabled={!items.length} onClick={use}>Use this</button>
        </QuestionBoard>
      )}
    </>
  );
}

export function TutorPad({ id, subjects, onOpen, onOpenNote, onAsk }: {
  id: string | null; subjects: Pick<StudySubject, "id" | "name" | "color">[]; onOpen: (id: string | null) => void; onOpenNote: (id: string) => void;
  /** "Teach me a topic": his lessons, which start from a topic and not from a question */ onAsk: () => void;
}) {
  const port = usePortrait(), [list, setList] = useState(false), chat = useResource(tutorThread(id ?? ""));
  useEffect(() => holdFullBoard(), []);                  // his pinned panel would squeeze the three columns: it steps aside here
  const teach = <button className="tt-btn" style={{ marginTop: 16 }} onClick={onAsk}>Teach me a topic</button>;
  return (
    <div className={"tt-pad" + (port ? " port" : "")}>
      <TutorSide onNew={() => onOpen(null)} onAsk={onAsk}><Threads subjects={subjects} cur={id} onOpen={onOpen} /></TutorSide>
      <div className="tt-mid">
        {(id || port) && (
          <div className="tt-hd">
            <h3>{id ? chat.data?.title ?? "" : "New question"}</h3>
            {port && <button className="tt-chip" onClick={() => setList(true)}>Your questions</button>}
            {port && id && <button className="tt-chip go" onClick={() => onOpen(null)}>+ New</button>}
            {id && <ChatMenu key={id} id={id} subjects={subjects} onGone={() => onOpen(null)} compact />}
          </div>
        )}
        <Conversation key={id ?? "new"} id={id} device="ipad" beside={!port} extra={<AddWorking chat={id} small />} onOpenNote={onOpenNote} onNew={() => onOpen(null)} onSent={onOpen} />
      </div>
      {!port && <Working id={id} />}
      {list && <Sheet onClose={() => setList(false)} center><h3 style={{ marginBottom: 12 }}>Your questions</h3><Threads subjects={subjects} cur={id} onOpen={(t) => { setList(false); onOpen(t); }} />{teach}</Sheet>}
    </div>
  );
}

/** The left column: his questions, a small New beside the heading, and "Teach me a topic" at the foot. */
export function TutorSide({ onNew, onAsk, children }: { onNew: () => void; onAsk: () => void; children: ReactNode }) {
  return (
    <nav className="tt-side" aria-label="Your questions">
      <div className="tt-sidehd"><h4>Your questions</h4><button className="tt-chip go" aria-label="New question" onClick={onNew}>+ New</button></div>
      <div className="tt-sidelist">{children}</div>
      <button className="tt-link" onClick={onAsk}>Teach me a topic</button>
    </nav>
  );
}
