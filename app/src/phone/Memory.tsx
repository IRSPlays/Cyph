/* Memory: what Cyph knows, file by file. Tap a line to open it, then edit it in place or remove it (with undo).
   What he wants to remember waits on top for a yes or no. Every change is logged and can be undone; anything that left
   his memory is kept in the archive and can come back. */
import { useState } from "react";
import { api } from "../lib/api";
import { memoryArchiveRes, memoryFile, memoryFiles, memoryLog, memoryOverview, proposalsRes } from "../lib/resources";
import { useResource } from "../lib/store";
import type { MemoryArchiveItem, MemoryChange } from "../lib/types";
import { errText, Failed, Head, I, say, Seg, Sheet } from "./kit";

/** The server's limit for one entry, per file (cyph/memory.py ENTRY_MAX): a person's card holds more. */
const ENTRY_MAX: Record<string, number> = { user: 1200, memory: 1200, people: 3500 };
const NAME: Record<string, string> = { user: "About you", memory: "His notes", people: "People & pets" };
const ABOUT: Record<string, string> = { him: "about you", person: "about a person", pet: "about a pet", project: "about a project", place: "about a place", cyph: "his own note" };
const who = (s: string) => (s.startsWith("app:") ? s.slice(4) : s);
const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }); };
const reason = (why: string, max: number) =>
  /secret/.test(why) ? "That looks like a secret (a key, password, token or long number). It was not saved, and never will be."
  : /too long/.test(why) ? `Too long (max ${max} characters). Split it into two.`
  : /already known/.test(why) ? "He already knows that one."
  : /cap/.test(why) ? "This file is full. Remove or shorten something first."
  : why;

export function Memory() {
  const [cur, setCur] = useState("user");
  const files = useResource(memoryFiles());
  const file = useResource(memoryFile(cur));
  const log = useResource(memoryLog());
  const proposals = useResource(proposalsRes());
  const overview = useResource(memoryOverview());
  const archive = useResource(memoryArchiveRes());
  const [q, setQ] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ old: string; text: string } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [rej, setRej] = useState("");
  const [fresh, setFresh] = useState("");
  const [busy, setBusy] = useState(false);
  const [side, setSide] = useState<"log" | "archive">("log");
  const max = ENTRY_MAX[cur] ?? 1200;
  const meta = files.data?.find((f) => f.key === cur);
  const entries = file.data?.entries ?? [];
  const changes = log.data ?? [];
  const needle = q?.trim().toLowerCase() ?? "";
  const shown = needle ? entries.filter((e) => e.toLowerCase().includes(needle)) : entries;
  const origin = (text: string): MemoryChange | undefined => [...changes].reverse().find((c) => c.new === text && c.file === meta?.file && c.action !== "undo");
  const refreshAll = () => { void file.refresh(); void files.refresh(); void log.refresh(); void archive.refresh(); void overview.refresh(); };

  const edit = async (action: "add" | "replace" | "remove", text: string, match = "", key = cur) => {
    setBusy(true);
    try {
      const r = await api.memoryEdit(key, action, text, match);
      if (r.rejected.length) { setRej(reason(r.rejected[0].why, ENTRY_MAX[key] ?? 1200)); return false; }
      setRej("");
      refreshAll();
      return true;
    } catch (e) { setRej(errText(e)); return false; } finally { setBusy(false); }
  };
  const remove = async (text: string) => {
    const key = cur;
    if (await edit("remove", "", text)) {
      setOpen(null); setArmed(null);
      say("Removed. It's in the archive.", "Undo", () => void edit("add", text, "", key).then((ok) => ok && say("Put back.")));
    } else say(rej || "Could not remove it.");
  };
  const saveEdit = async () => {
    if (!editing) return;
    const t = editing.text.trim();
    if (!t || t === editing.old) return setEditing(null);
    if (await edit("replace", t, editing.old)) { setEditing(null); setOpen(t); setFresh(t); say("Changed. The old line is in the archive."); }
  };
  const add = async () => {
    const t = draft.trim();
    if (!t || t.length > max) return;
    if (await edit("add", t)) { setAdding(false); setDraft(""); setFresh(t); say("Written down."); }
  };
  const answer = async (id: string, v: "accept" | "reject") => {
    try { await api.answerProposal(id, v); say(v === "accept" ? "Remembered." : "Dropped. He won't keep it."); void proposals.refresh(); refreshAll(); } catch (e) { say(errText(e)); }
  };
  const undo = async (c: MemoryChange) => { try { await api.memoryUndo(c.n); say("Undone. The undo is logged too."); refreshAll(); } catch (e) { say(errText(e)); } };
  const restore = async (a: MemoryArchiveItem) => { try { await api.memoryRestore(a.file, a.n); say(`Back in ${NAME[a.file] ?? a.file}.`); refreshAll(); } catch (e) { say(errText(e)); } };
  const pending = proposals.data ?? [];

  return (
    <>
      <Head backBtn small={meta ? `What he knows · ${meta.file}` : "What he knows"}
        right={<button className={"ib" + (q !== null ? " on" : "")} aria-label="Search memory" onClick={() => setQ(q === null ? "" : null)}><I k="search" /></button>}>
        {(NAME[cur] ?? "About you").split(" ").slice(0, -1).join(" ")} <i>{(NAME[cur] ?? "About you").split(" ").slice(-1)[0]}</i>
      </Head>
      <div className="bd">
        {q !== null && <div className="srch"><I k="search" s={18} /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${NAME[cur] ?? cur}`} aria-label="Search this file" /></div>}

        {pending.map((p) => (
          <div className="mem prop" key={p.id}>
            <div className="mt">
              <span className="tagm">WANTS TO REMEMBER · {(ABOUT[p.about ?? ""] ?? "new").toUpperCase()}{p.who ? ` · ${p.who.toUpperCase()}` : ""}</span>
              <span style={{ marginTop: 6 }}>{p.text}</span>
              <small>{p.why || "from chat"} → {NAME[p.file] ?? p.file}</small>
            </div>
            <div className="acts"><button style={{ background: "var(--ne)", color: "#0b1a0d", borderColor: "var(--ne)" }} onClick={() => void answer(p.id, "accept")}><I k="check" s={14} />Keep</button><button onClick={() => void answer(p.id, "reject")}><I k="x" s={14} />Not that</button></div>
          </div>
        ))}

        <div className="mfiles">
          {(files.data ?? [{ key: "user", file: "USER.md", heading: "", used: 0, cap: 1 }]).map((f) => {
            const fp = Math.min(100, Math.round((f.used / Math.max(1, f.cap)) * 100));
            return (
              <button key={f.key} className={"mfile" + (f.key === cur ? " on" : "")} onClick={() => { setCur(f.key); setOpen(null); setEditing(null); setRej(""); }}>
                <b>{f.file || NAME[f.key]}</b>
                <small>{NAME[f.key] ?? f.heading}</small>
                <div className="pbar"><i style={{ width: `${Math.max(2, fp)}%`, background: fp > 85 ? "var(--am)" : undefined }} /></div>
                <small>{fp}% full</small>
              </button>
            );
          })}
        </div>

        {rej && !adding && <div className="err" style={{ marginBottom: 8 }}>✕ {rej}</div>}
        <Failed error={file.data ? "" : file.error} retry={() => void file.refresh()} />

        {shown.map((text, i) => {
          const isOpen = open === text;
          const isEd = editing?.old === text;
          const o = origin(text);
          return (
            <div key={text + i} className={"mem" + (isOpen ? " open" : "") + (fresh === text ? " fresh" : "")}>
              {isEd ? (
                <div className="ed">
                  <textarea className="inp" style={{ minHeight: 120 }} autoFocus value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} aria-label="Edit this memory" />
                  <div className="row" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className={"cnt" + (editing.text.length > max ? " over" : "")}>{editing.text.length} / {max}</span>
                    <span style={{ flex: 1 }} />
                    <button className="pbtn sm" onClick={() => { setEditing(null); setRej(""); }}>Cancel</button>
                    <button className="pbtn sm go" disabled={busy || !editing.text.trim() || editing.text.length > max} onClick={() => void saveEdit()}>{busy ? "Saving…" : "Save"}</button>
                  </div>
                  {rej && <div className="err" style={{ marginTop: 8 }}>✕ {rej}</div>}
                </div>
              ) : <>
                <button className="mt" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : text); setArmed(null); }}>
                  <span>{text}</span>
                  <small>#{String(i + 1).padStart(2, "0")} · {o ? `${who(o.source)} · ${when(o.t)}` : "older"} · {text.length}/{max}</small>
                </button>
                {isOpen && (
                  <div className="acts">
                    <button onClick={() => { setEditing({ old: text, text }); setRej(""); }}><I k="edit" s={14} />Edit</button>
                    <button className="rm" disabled={busy} onClick={() => (armed === text ? void remove(text) : setArmed(text))}><I k="trash" s={14} />{armed === text ? "Sure? Tap again" : "Remove"}</button>
                  </div>
                )}
              </>}
            </div>
          );
        })}
        {file.ready && !shown.length && <div className="empty">{needle ? "Nothing matches." : "Nothing here yet."}</div>}
        {!needle && <button className="addrow" onClick={() => { setAdding(true); setRej(""); }}><I k="plus" />Add something to {NAME[cur]?.toLowerCase() ?? "memory"}</button>}

        <div className="plbl" style={{ marginTop: 24 }}>History</div>
        <Seg items={[["log", "Changes"], ["archive", `Archive${archive.data?.length ? ` · ${archive.data.length}` : ""}`]]} value={side} onChange={setSide} />
        <div className="card list">
          {side === "log" && <>
            {[...changes].reverse().slice(0, 40).map((c) => (
              <div className="logi" key={c.n} style={{ opacity: c.undone ? 0.45 : 1 }}>
                <span className={"act " + c.action}>{c.action}</span>
                <div>
                  <small className="small">{who(c.source)} · {c.file} · {when(c.t)}</small>
                  {c.old && c.action !== "remove" && <div><s>{c.old}</s></div>}
                  <div>{c.action === "remove" ? c.old : c.action === "undo" ? `undo of #${c.undo_of}` : c.new}</div>
                </div>
                <button className="pbtn sm" disabled={c.undone || c.action === "undo" || c.action === "rewrite"} onClick={() => void undo(c)}>{c.undone ? "Undone" : "Undo"}</button>
              </div>
            ))}
            {log.ready && !changes.length && <div className="empty">No changes yet.</div>}
          </>}
          {side === "archive" && <>
            {(archive.data ?? []).map((a) => (
              <div className="logi" key={a.file + a.n}>
                <span className="act replace">{a.why}</span>
                <div><small className="small">{NAME[a.file] ?? a.file} · {when(a.t)}</small><div>{a.text}</div></div>
                <button className="pbtn sm go" onClick={() => void restore(a)}>Restore</button>
              </div>
            ))}
            {archive.ready && !archive.data?.length && <div className="empty">Nothing has left his memory yet.</div>}
          </>}
        </div>
        {overview.data && <p className="small" style={{ margin: "12px 4px" }}>Also read when needed: {overview.data.daily_today} lines of today's notes, {overview.data.imports} imported files, {overview.data.sessions} past sessions.{overview.data.digest ? ` Nightly review ran ${when(overview.data.digest.last_run)}.` : " The nightly review has never run."}</p>}
      </div>

      <Sheet open={adding} onClose={() => { setAdding(false); setRej(""); }} title="Something to remember">
        <p className="small" style={{ marginTop: -6, marginBottom: 10 }}>Goes into {NAME[cur] ?? cur}. One fact, the way you'd say it out loud.</p>
        <textarea className="inp" style={{ minHeight: 140 }} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="I'm allergic to peanuts" aria-label="New memory" />
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
          <span className={"cnt" + (draft.length > max ? " over" : "")}>{draft.length} / {max}</span>
          <span style={{ flex: 1 }} />
          <button className="pbtn go" disabled={busy || !draft.trim() || draft.length > max} onClick={() => void add()}>{busy ? "Saving…" : "Save"}</button>
        </div>
        {rej && <div className="err" style={{ marginTop: 8 }}>✕ {rej}</div>}
      </Sheet>
    </>
  );
}
