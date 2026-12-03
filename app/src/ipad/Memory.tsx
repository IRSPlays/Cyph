import { useRef, useState } from "react";
import { api } from "../lib/api";
import { memoryArchiveRes, memoryFile, memoryFiles, memoryLog, memoryOverview, proposalsRes } from "../lib/resources";
import { useResource } from "../lib/store";
import { toast } from "../lib/toast";
import type { MemoryArchiveItem, MemoryChange, MemoryOverview } from "../lib/types";
import { errText, Seg, Sheet, useTwice } from "./kit";

/** The server's limit for one entry, per file (cyph/memory.py ENTRY_MAX): a person's card holds more. */
export const ENTRY_MAX: Record<string, number> = { user: 1200, memory: 1200, people: 3500 };
const NOTES: Record<string, string> = { user: "who you are, what you like", memory: "his own decisions and quirks", people: "friends and pets, one card each" };
const TITLE: Record<string, [string, string]> = { user: ["About", "you"], memory: ["His own", "notes"], people: ["People", "and pets"] };
const ABOUT: Record<string, string> = { him: "about you", person: "about a person", pet: "about a pet", project: "about a project", place: "about a place", cyph: "Cyph's own note" };
const who = (s: string) => (s.startsWith("app:") ? s.slice(4) : s);
const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); };
const reason = (why: string, max: number) =>
  /secret/.test(why) ? "That looks like a secret (a key, password, token or long number). It was not saved, and never will be."
  : /too long/.test(why) ? `Too long (max ${max} characters). Split it into two.`
  : /already known/.test(why) ? "He already knows that one."
  : /cap/.test(why) ? "This file is full. Delete or shorten something first."
  : why;
type Digest = NonNullable<MemoryOverview["digest"]>;
const digestLine = (d?: Digest | null) => {
  if (d === undefined) return "–";
  if (!d) return "never ran";
  const at = new Date(d.last_run);
  if (isNaN(at.getTime())) return "–";
  const hrs = Math.round((Date.now() - at.getTime()) / 3600e3);
  return (hrs < 1 ? "just now" : hrs < 36 ? `${hrs} h ago` : `${Math.round(hrs / 24)} d ago`) + (d.applied === undefined ? "" : ` · ${d.applied} changed${d.merged ? `, ${d.merged} merged` : ""}`);
};
const digestLate = (d?: Digest | null) => d === null || (!!d && Date.now() - new Date(d.last_run).getTime() > 36 * 3600e3);

export function Memory() {
  const [cur, setCur] = useState("user");
  const files = useResource(memoryFiles());
  const file = useResource(memoryFile(cur));
  const log = useResource(memoryLog());
  const proposals = useResource(proposalsRes());
  const overview = useResource(memoryOverview());
  const archive = useResource(memoryArchiveRes());
  const [q, setQ] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ old: string; text: string; snap: string } | null>(null);
  const [swiped, setSwiped] = useState<string | null>(null);
  const [side, setSide] = useState<"log" | "archive">("log");
  const [rej, setRej] = useState("");
  const [fresh, setFresh] = useState("");
  const [armed, twice] = useTwice();
  const max = ENTRY_MAX[cur] ?? 1200;
  const meta = files.data?.find((f) => f.key === cur);
  const entries = file.data?.entries ?? [];
  const changes = log.data ?? [];
  const shown = q ? entries.filter((e) => e.toLowerCase().includes(q.toLowerCase())) : entries;
  const origin = (text: string): MemoryChange | undefined => [...changes].reverse().find((c) => c.new === text && c.file === meta?.file && c.action !== "undo");
  const refreshAll = () => { void file.refresh(); void files.refresh(); void log.refresh(); void archive.refresh(); void overview.refresh(); };

  const edit = async (action: "add" | "replace" | "remove", text: string, match = "") => {
    try {
      const r = await api.memoryEdit(cur, action, text, match);
      if (r.rejected.length) { setRej(reason(r.rejected[0].why, max)); return false; }
      setRej("");
      refreshAll();
      return true;
    } catch (e) { setRej(errText(e)); return false; }
  };
  const answer = async (id: string, v: "accept" | "reject") => {
    try { await api.answerProposal(id, v); toast(v === "accept" ? "Remembered. It's in the log." : "Forgotten before it started."); void proposals.refresh(); refreshAll(); } catch (e) { toast(errText(e)); }
  };
  const undo = async (c: MemoryChange) => { try { await api.memoryUndo(c.n); toast("Undone. The undo is logged too."); refreshAll(); } catch (e) { toast(errText(e)); } };
  const restore = async (a: MemoryArchiveItem) => { try { await api.memoryRestore(a.file, a.n); toast("Back in " + (files.data?.find((f) => f.key === a.file)?.file ?? a.file) + "."); refreshAll(); } catch (e) { toast(errText(e)); } };
  const stale = !!editing && editing.snap !== JSON.stringify(entries);
  const pending = proposals.data ?? [];
  const [t1, t2] = TITLE[cur] ?? ["Memory", ""];

  return (
    <div className="ip-page">
      <div className="ip-hd">
        <div><p>What Cyph knows · {meta?.file ?? "…"}</p><h2>{t1} <i>{t2}</i></h2></div>
        <div className="ip-sp" />
        {q !== null
          ? <input className="ip-in" style={{ width: 240 }} autoFocus value={q} placeholder="Search this file" onChange={(e) => setQ(e.target.value)} onBlur={() => !q && setQ(null)} />
          : <button className="ip-chip" onClick={() => setQ("")}>Search</button>}
        <button className="ip-chip go" onClick={() => { setAdding(true); setRej(""); }}>+ Add</button>
      </div>
      <div className="ip-mem">
        <div className="ip-rise">
          <div className="ip-files">
            {(files.data ?? []).map((f) => {
              const pc = Math.min(100, Math.round((f.used / Math.max(1, f.cap)) * 100));
              return (
                <button key={f.key} className={"ip-file" + (f.key === cur ? " on" : "")} onClick={() => { setCur(f.key); setRej(""); setSwiped(null); setQ(null); }}>
                  <b>{f.file}</b><p>{NOTES[f.key] ?? f.heading}</p>
                  <div className="ip-meter"><i style={{ width: `${Math.max(2, pc)}%`, background: pc > 85 ? "var(--am)" : undefined }} /></div>
                  <p style={{ margin: "6px 0 0" }}>{f.used.toLocaleString()} / {f.cap.toLocaleString()} · {pc}%</p>
                </button>
              );
            })}
          </div>
          <div className="ip-card" style={{ marginTop: 14, padding: 14 }}>
            <div className="ip-lbl">Read when needed</div>
            {([["today's notes", `${overview.data?.daily_today ?? "–"} lines`], ["yesterday", `${overview.data?.daily_yesterday ?? "–"} lines`], ["imports", `${overview.data?.imports ?? "–"} files`], ["sessions", `${overview.data?.sessions ?? "–"}`], ["kept, never deleted", `${overview.data?.archived ?? "–"}`], ["snapshots", `${overview.data?.snapshots ?? "–"}`]] as [string, string][]).map(([a, b]) => <div className="ip-due" key={a}><b>{a}</b><span>{b}</span></div>)}
            <div className="ip-due" title="Every night he reads the last days of chat and updates his long-term memory"><b>nightly review</b><span style={{ color: digestLate(overview.data?.digest) ? "var(--am)" : undefined }}>{digestLine(overview.data?.digest)}</span></div>
          </div>
        </div>

        <div style={{ minWidth: 0 }}>
          <div className="ip-rows">
            {pending.map((p) => (
              <div className="ip-prop" key={p.id}>
                <div className="ip-lbl" style={{ color: "var(--am)", margin: 0 }}>Cyph wants to remember · {ABOUT[p.about ?? ""] ?? "new"}{p.who ? ` · ${p.who}` : ""}</div>
                <q>{p.text}</q>
                <p>{p.why || "proposed in chat"} → {files.data?.find((f) => f.key === p.file)?.file ?? p.file}</p>
                <div className="ip-row2"><button className="ip-chip go" onClick={() => void answer(p.id, "accept")}>Remember</button><button className="ip-chip" onClick={() => void answer(p.id, "reject")}>Not that</button></div>
              </div>
            ))}
            {rej && !adding && !editing && <div className="ip-err">✕ {rej}</div>}
            {shown.map((text, i) => (
              <Entry key={text + i} text={text} n={i} o={origin(text)} max={max} swiped={swiped === text} fresh={fresh === text} armed={armed === text}
                onSwipe={(on) => setSwiped(on ? text : null)}
                onEdit={() => { setSwiped(null); setRej(""); setEditing({ old: text, text, snap: JSON.stringify(entries) }); }}
                onRemove={() => twice(text, () => void edit("remove", "", text).then((ok) => { if (ok) { toast("Removed. Undo it in the log below."); setSwiped(null); } }))} />
            ))}
            {file.ready && !shown.length && <div className="ip-empty">{q ? "Nothing matches." : "Nothing here yet. Tap + Add."}</div>}
            <Failed2 error={file.error} retry={() => void file.refresh()} />
          </div>

          <div className="ip-card" style={{ marginTop: 18 }}>
            <div className="ip-row2" style={{ marginBottom: 6 }}>
              <div className="ip-lbl" style={{ margin: 0 }}>{side === "log" ? "What changed" : "Kept, never deleted"}</div><span className="ip-sp" />
              <Seg items={[["log", "Changes"], ["archive", `Archive${archive.data?.length ? ` · ${archive.data.length}` : ""}`]]} value={side} onChange={setSide} />
            </div>
            {side === "log" && <>
              {[...changes].reverse().slice(0, 40).map((c) => (
                <div className="ip-log" key={c.n} style={{ opacity: c.undone ? 0.45 : 1 }}>
                  <span className={"ip-act " + c.action}>{c.action}</span>
                  <div className="ip-sel" style={{ minWidth: 0 }}>
                    <small className="ip-small">{who(c.source)} · {c.file} · {when(c.t)}</small>
                    {c.old && c.action !== "remove" && <div><s>{c.old}</s></div>}
                    <div><ins>{c.action === "remove" ? c.old : c.action === "undo" ? `undo of #${c.undo_of}` : c.new}</ins></div>
                  </div>
                  <button className="ip-chip sm" disabled={c.undone || c.action === "undo" || c.action === "rewrite"} onClick={() => void undo(c)}>{c.undone ? "undone" : "Undo"}</button>
                </div>
              ))}
              {log.ready && !changes.length && <div className="ip-empty">No changes yet.</div>}
            </>}
            {side === "archive" && <>
              {(archive.data ?? []).map((a) => (
                <div className="ip-log" key={a.file + a.n}>
                  <span className="ip-act replace">{a.why}</span>
                  <div className="ip-sel" style={{ minWidth: 0 }}><small className="ip-small">{files.data?.find((f) => f.key === a.file)?.file ?? a.file} · {when(a.t)}</small><div>{a.text}</div></div>
                  <button className="ip-chip go sm" onClick={() => void restore(a)}>Restore</button>
                </div>
              ))}
              {archive.ready && !archive.data?.length && <div className="ip-empty">Nothing has left his memory yet. Anything replaced, removed or merged lands here.</div>}
            </>}
          </div>
        </div>
      </div>

      {adding && <Writer title="Something to remember" sub={meta?.file ?? ""} initial="" max={max} rej={rej} onClose={() => { setAdding(false); setRej(""); }}
        onSave={async (v) => { if (await edit("add", v)) { setAdding(false); setFresh(v); toast("Written down. It's in the log."); } }} />}
      {editing && <Writer title="Edit" sub={meta?.file ?? ""} initial={editing.old} max={max} rej={rej} stale={stale}
        onReload={() => { setEditing({ ...editing, snap: JSON.stringify(entries) }); refreshAll(); }}
        onClose={() => { setEditing(null); setRej(""); }}
        onSave={async (v) => { if (v === editing.old) return setEditing(null); if (await edit("replace", v, editing.old)) { setEditing(null); setFresh(v); toast("Changed. The old line is in the archive."); } }} />}
    </div>
  );
}

function Failed2({ error, retry }: { error: string; retry: () => void }) {
  return error ? <div className="ip-err">Could not load: {error}<button className="ip-chip sm" onClick={retry}>Try again</button></div> : null;
}

/** One memory. Swipe it left (or tap it) to show Edit and Remove. */
function Entry({ text, n, o, max, swiped, fresh, armed, onSwipe, onEdit, onRemove }: { text: string; n: number; o?: MemoryChange; max: number; swiped: boolean; fresh: boolean; armed: boolean; onSwipe: (on: boolean) => void; onEdit: () => void; onRemove: () => void }) {
  const st = useRef<{ x: number; y: number; dx: number; on: boolean; pid: number } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const down = (e: React.PointerEvent) => { if (e.pointerType === "mouse" && e.button !== 0) return; st.current = { x: e.clientX, y: e.clientY, dx: 0, on: false, pid: e.pointerId }; };
  const move = (e: React.PointerEvent) => {
    const s = st.current;
    if (!s || s.pid !== e.pointerId) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (!s.on) { if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) { s.on = true; (e.currentTarget as Element).setPointerCapture(e.pointerId); } else if (Math.abs(dy) > 10) { st.current = null; return; } else return; }
    s.dx = dx;
    const base = swiped ? -168 : 0;
    if (body.current) { body.current.classList.add("drag"); body.current.style.transform = `translateX(${Math.max(-200, Math.min(0, base + dx))}px)`; }
  };
  const up = () => {
    const s = st.current;
    st.current = null;
    if (body.current) { body.current.classList.remove("drag"); body.current.style.transform = ""; }
    if (!s) return;
    if (!s.on) { onSwipe(!swiped); return; }
    onSwipe(swiped ? s.dx > -60 ? false : true : s.dx < -60);
  };
  return (
    <div className={"ip-ent" + (swiped ? " swiped" : "") + (fresh ? " new" : "")}>
      <div className="ip-acts"><button className="ed" onClick={onEdit}>Edit</button><button className={"rm" + (armed ? " sure" : "")} onClick={onRemove}>{armed ? "Sure?" : "Remove"}</button></div>
      <div className="ip-body" ref={body} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {text}
        <small>#{String(n + 1).padStart(2, "0")} · {o ? `${who(o.source)} · ${when(o.t)}` : "older"} · {text.length} / {max}</small>
      </div>
    </div>
  );
}

function Writer({ title, sub, initial, max, rej, stale, onReload, onClose, onSave }: { title: string; sub: string; initial: string; max: number; rej: string; stale?: boolean; onReload?: () => void; onClose: () => void; onSave: (v: string) => Promise<void> | void }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const go = async () => { const t = v.trim(); if (!t || t.length > max || busy) return; setBusy(true); try { await onSave(t); } finally { setBusy(false); } };
  return (
    <Sheet onClose={onClose}>
      <div className="ip-lbl"><b>●</b> {sub}</div>
      <h3>{title}</h3>
      {stale && <div className="ip-err" style={{ color: "var(--am)" }}>⚠ This file changed on another device. Saving a line that changed is refused, so nothing gets overwritten.<button className="ip-chip sm am" onClick={onReload}>Reload</button></div>}
      <textarea className="ip-in ip-serif" style={{ fontSize: 19, minHeight: 150 }} autoFocus value={v} onChange={(e) => setV(e.target.value)}
        placeholder="One fact, the way you'd say it out loud" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void go(); }} />
      <div className="ip-row2" style={{ marginTop: 10 }}>
        <span className="ip-small" style={{ color: v.length > max ? "var(--co)" : undefined }}>{v.length} / {max}</span>
        <span className="ip-sp" />
        <button className="ip-chip" onClick={onClose}>Cancel</button>
        <button className="ip-chip go" disabled={busy || !v.trim() || v.length > max} onClick={() => void go()}>{busy ? "Saving…" : "Save"}</button>
      </div>
      {rej && <div className="ip-err">✕ {rej}</div>}
    </Sheet>
  );
}
