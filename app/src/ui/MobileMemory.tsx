import { useState } from "react";
import { api } from "../lib/api";
import { memoryArchiveRes, memoryFile, memoryFiles, memoryLog, memoryOverview, proposalsRes } from "../lib/resources";
import { useResource } from "../lib/store";
import { toast } from "../lib/toast";
import type { MemoryArchiveItem, MemoryChange, MemoryOverview } from "../lib/types";

const ENTRY_MAX: Record<string, number> = { user: 1200, memory: 1200, people: 3500 }; // the server's per-file limits
const NOTES: Record<string, string> = { user: "about you", memory: "his own notes", people: "people and pets" };
const ABOUT: Record<string, string> = { him: "ABOUT YOU", person: "ABOUT A PERSON", pet: "ABOUT A PET", project: "ABOUT A PROJECT", place: "ABOUT A PLACE", cyph: "HIS OWN NOTE" };
const errText = (e: unknown) => (e as { detail?: string })?.detail ?? "That did not work";
const reason = (why: string, max = 1200) =>
  /secret/.test(why) ? "That looks like a secret, so it was not saved."
  : /too long/.test(why) ? `Too long (max ${max} characters). Split it in two.`
  : /already known/.test(why) ? "He already knows that one."
  : /cap/.test(why) ? "This file is full."
  : why;
const day = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
const who = (source: string) =>
  source.startsWith("app:") ? "you, " + source.slice(4)
  : source === "digest" ? "nightly review"
  : source === "curator" || source === "chat" ? "from chat"
  : source === "consolidate" ? "tidy-up"
  : source;
const reviewLine = (d?: MemoryOverview["digest"]) => {
  if (d === undefined) return "–";
  if (!d) return "never ran";
  const hrs = Math.round((Date.now() - new Date(d.last_run).getTime()) / 3600e3);
  const ago = isNaN(hrs) ? "–" : hrs < 1 ? "just now" : hrs < 36 ? `${hrs} h ago` : `${Math.round(hrs / 24)} days ago`;
  return ago + (d.applied === undefined ? "" : ` · ${d.applied} changed${d.merged ? `, ${d.merged} merged` : ""}${d.refused ? `, ${d.refused} refused` : ""}`);
};
const reviewLate = (d?: MemoryOverview["digest"]) => d === null || (!!d && Date.now() - new Date(d.last_run).getTime() > 36 * 3600e3);

/** A people entry starts with the name and a colon ("Adam: ..."): show the name as a tag and the rest as the text. */
const card = (key: string, text: string) => {
  const m = key === "people" ? /^([^:]{1,40}):\s*(.*)$/s.exec(text) : null;
  return m ? { name: m[1], body: m[2] } : { name: "", body: text };
};

type View = { page: "home" } | { page: "file"; key: string } | { page: "history" };

/** The phone's Memory page: what he wants to remember, the three files, and the history with undo and restore. */
export function MobileMemory() {
  const [view, setView] = useState<View>({ page: "home" });
  return (
    <div className="mpage">
      {view.page === "home" && <Home go={setView} />}
      {view.page === "file" && <FileView fileKey={view.key} back={() => setView({ page: "home" })} />}
      {view.page === "history" && <History back={() => setView({ page: "home" })} />}
    </div>
  );
}

function Home({ go }: { go: (v: View) => void }) {
  const files = useResource(memoryFiles());
  const proposals = useResource(proposalsRes());
  const overview = useResource(memoryOverview());
  const pending = proposals.data ?? [];
  const o = overview.data;
  const answer = async (id: string, verdict: "accept" | "reject") => {
    try {
      await api.answerProposal(id, verdict);
      toast(verdict === "accept" ? "Remembered. It's in the history." : "Forgotten before it started.");
      void proposals.refresh();
      void files.refresh();
      void overview.refresh();
    } catch (e) {
      toast(errText(e));
    }
  };
  return (
    <>
      {pending.length > 0 && (
        <div className="mcard warn">
          <div className="lbl">HE WANTS TO REMEMBER <b>{pending.length} waiting</b></div>
          {pending.map((p) => (
            <div className="mprop" key={p.id}>
              {p.about && <div className={"mabout " + p.about}>{ABOUT[p.about] ?? p.about}{p.who ? <span> · {p.who}</span> : null}</div>}
              <q>{p.text}</q>
              {p.why && <small>{p.why}</small>}
              <div className="mbtns">
                <button className="mbtn on" onClick={() => void answer(p.id, "accept")}>REMEMBER</button>
                <button className="mbtn" onClick={() => void answer(p.id, "reject")}>NOT THAT</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="mcard">
        <div className="lbl">ALWAYS IN HIS HEAD <b>tap to open</b></div>
        {(files.data ?? []).map((f) => {
          const pc = Math.max(1, Math.round((f.used / f.cap) * 100));
          return (
            <button key={f.key} className="mfile" onClick={() => go({ page: "file", key: f.key })}>
              <h5>{f.file}<small>{NOTES[f.key]}</small></h5>
              <div className="mmeter"><i style={{ width: `${pc}%` }} /></div>
              <div className="mnum"><span>{f.used.toLocaleString()} / {f.cap.toLocaleString()} chars</span><span>{pc}%</span></div>
            </button>
          );
        })}
      </div>
      <div className="mcard">
        <div className="mrow2"><span>NIGHTLY REVIEW</span><b style={reviewLate(o?.digest) ? { color: "var(--am)" } : undefined}>{reviewLine(o?.digest)}</b></div>
        <button className="mlink" onClick={() => go({ page: "history" })}>
          <span>HISTORY AND ARCHIVE</span><b>{o?.archived ?? "–"} kept ›</b>
        </button>
        <p>Nothing he forgets is deleted. It moves to the archive, and you can bring it back.</p>
      </div>
    </>
  );
}

function FileView({ fileKey, back }: { fileKey: string; back: () => void }) {
  const files = useResource(memoryFiles());
  const file = useResource(memoryFile(fileKey));
  const MAX_ENTRY = ENTRY_MAX[fileKey] ?? 1200;
  const log = useResource(memoryLog());
  const overview = useResource(memoryOverview());
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sure, setSure] = useState<string | null>(null);
  const [rej, setRej] = useState("");
  const meta = files.data?.find((f) => f.key === fileKey);
  const entries = file.data?.entries ?? [];
  const shown = q.trim() ? entries.filter((e) => e.toLowerCase().includes(q.trim().toLowerCase())) : entries;
  const changes = log.data ?? [];
  const origin = (t: string): MemoryChange | undefined => [...changes].reverse().find((c) => c.new === t && c.file === meta?.file && c.action !== "undo");
  const refresh = () => {
    void file.refresh();
    void files.refresh();
    void log.refresh();
    void overview.refresh();
  };
  const edit = async (action: "add" | "replace" | "remove", t: string, match = "") => {
    try {
      const res = await api.memoryEdit(fileKey, action, t, match);
      if (res.rejected.length) {
        setRej(reason(res.rejected[0].why, MAX_ENTRY));
        return false;
      }
      setRej("");
      refresh();
      return true;
    } catch (e) {
      setRej(errText(e));
      return false;
    }
  };
  const add = async () => {
    const v = draft.trim();
    if (!v) return;
    if (v.length > MAX_ENTRY) return setRej(reason("too long", MAX_ENTRY));
    if (await edit("add", v)) {
      setDraft("");
      toast("Written down.");
    }
  };
  const save = async (old: string) => {
    const v = text.trim();
    if (!v || v === old) return setEditing(null);
    if (v.length > MAX_ENTRY) return setRej(reason("too long", MAX_ENTRY));
    if (await edit("replace", v, old)) setEditing(null);
  };
  const remove = async (e: string) => {
    if (sure !== e) return setSure(e);
    setSure(null);
    if (await edit("remove", "", e)) toast("Moved to the archive. You can restore it.");
  };
  const pc = meta ? Math.max(1, Math.round((meta.used / meta.cap) * 100)) : 0;
  return (
    <>
      <div className="mback">
        <button onClick={back} aria-label="back to memory">‹ {meta?.file ?? fileKey}</button>
        <span>{entries.length} entries</span>
      </div>
      {meta && (
        <div className="mfile static">
          <div className="mmeter"><i style={{ width: `${pc}%` }} /></div>
          <div className="mnum"><span>{meta.used.toLocaleString()} / {meta.cap.toLocaleString()} chars</span><span>{NOTES[fileKey]}</span></div>
        </div>
      )}
      <input className="msearch" value={q} placeholder={`Search ${NOTES[fileKey] ?? "memory"}`} onChange={(e) => setQ(e.target.value)} />
      {shown.length === 0 && <div className="mcard"><p>{q ? "Nothing matches." : "Nothing here yet. Add the first thing below."}</p></div>}
      {shown.map((e) => {
        const c = card(fileKey, e);
        const o = origin(e);
        return (
          <div className="ment" key={e}>
            <div className="mtop">
              {c.name ? <span className="mname">{c.name}</span> : <span />}
              {editing !== e && (
                <span className="mact">
                  <button aria-label="edit" onClick={() => { setEditing(e); setText(e); setRej(""); }}>✎</button>
                  <button aria-label={sure === e ? "tap again to confirm" : "remove"} className={sure === e ? "sure" : ""} onClick={() => void remove(e)}>{sure === e ? "SURE?" : "✕"}</button>
                </span>
              )}
            </div>
            {editing === e ? (
              <>
                <textarea value={text} rows={4} onChange={(ev) => setText(ev.target.value)} />
                <div className="mnum"><span>{text.length} / {MAX_ENTRY}</span></div>
                <div className="mbtns">
                  <button className="mbtn on" onClick={() => void save(e)}>SAVE</button>
                  <button className="mbtn" onClick={() => setEditing(null)}>CANCEL</button>
                </div>
              </>
            ) : (
              <>
                <p className="mtext">{c.name ? c.body : e}</p>
                {o && <div className="mnum"><span>{who(o.source)} · {day(o.t)}</span></div>}
              </>
            )}
          </div>
        );
      })}
      {rej && <div className="mrej">✕ {rej}</div>}
      <div className="madd">
        <input value={draft} placeholder="Remember something…" autoComplete="off" enterKeyHint="done"
          onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <button className="go" aria-label="add" disabled={!draft.trim()} onClick={() => void add()}>＋</button>
      </div>
    </>
  );
}

function History({ back }: { back: () => void }) {
  const [tab, setTab] = useState<"changes" | "archive">("archive");
  const files = useResource(memoryFiles());
  const log = useResource(memoryLog());
  const archive = useResource(memoryArchiveRes());
  const overview = useResource(memoryOverview());
  const kept = archive.data ?? [];
  const recent = [...(log.data ?? [])].reverse().slice(0, 40);
  const fname = (k: string) => files.data?.find((f) => f.key === k)?.file ?? k;
  const refresh = () => {
    void archive.refresh();
    void files.refresh();
    void log.refresh();
    void overview.refresh();
  };
  const restore = async (a: MemoryArchiveItem) => {
    try {
      await api.memoryRestore(a.file, a.n);
      toast("Back in " + fname(a.file) + ".");
      refresh();
    } catch (e) {
      toast(errText(e));
    }
  };
  const undo = async (c: MemoryChange) => {
    try {
      await api.memoryUndo(c.n);
      toast("Undone. The undo is logged too.");
      refresh();
    } catch (e) {
      toast(errText(e));
    }
  };
  return (
    <>
      <div className="mback">
        <button onClick={back} aria-label="back to memory">‹ HISTORY</button>
        <span>nothing is deleted</span>
      </div>
      <div className="mseg">
        <button className={tab === "changes" ? "on" : ""} onClick={() => setTab("changes")}>CHANGES</button>
        <button className={tab === "archive" ? "on" : ""} onClick={() => setTab("archive")}>ARCHIVE{kept.length ? ` · ${kept.length}` : ""}</button>
      </div>
      {tab === "archive" && (
        <>
          {kept.length === 0 && <div className="mcard"><p>Nothing has left his memory yet. Anything replaced, removed or merged away lands here.</p></div>}
          {kept.map((a) => (
            <div className="ment" key={a.file + a.n}>
              <div className="mtop"><span className="mwhy">{a.why.toUpperCase()} · {day(a.t)}</span><span className="mnum">{fname(a.file)}</span></div>
              <p className="mtext">{a.text}</p>
              <div className="mbtns"><button className="mbtn on" onClick={() => void restore(a)}>RESTORE</button></div>
            </div>
          ))}
        </>
      )}
      {tab === "changes" && (
        <>
          {recent.length === 0 && <div className="mcard"><p>No changes yet.</p></div>}
          {recent.map((c) => (
            <div className={"ment" + (c.undone ? " undone" : "")} key={c.n}>
              <div className="mtop"><span className="mwhy">{c.action.toUpperCase()} · {day(c.t)}</span><span className="mnum">{who(c.source)}</span></div>
              <p className="mtext">
                {c.old && <s>{c.old}</s>}
                {c.action === "remove" ? "− " : c.action === "undo" ? "↺ undo #" + c.undo_of : "+ "}{c.new ?? (c.action === "remove" ? c.old : "")}
              </p>
              <div className="mbtns"><button className="mbtn" disabled={c.undone || c.action === "undo" || c.action === "rewrite"} onClick={() => void undo(c)}>{c.undone ? "UNDONE" : "UNDO"}</button></div>
            </div>
          ))}
        </>
      )}
    </>
  );
}
