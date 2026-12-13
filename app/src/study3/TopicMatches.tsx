import "./study3.css";
import { useState } from "react";
import { api } from "../lib/api";
import { studyLibrary, studyMatches } from "../lib/resources";
import { useResource } from "../lib/store";
import { toast } from "../lib/toast";
import type { TopicMatch } from "../lib/types";

const OWN = "cyph.study.ownTopics";
const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);
const own = (): string[] => { try { return JSON.parse(localStorage.getItem(OWN) ?? "[]"); } catch { return []; } };
const keepOwn = (id: string) => { try { localStorage.setItem(OWN, JSON.stringify([...new Set([...own(), id])])); } catch { /* private mode */ } };

/** His old free-text topics, each with the syllabus topic that looks closest. Match folds it in; or he keeps it as his own. */
export function TopicMatches() {
  const res = useResource(studyMatches());
  const lib = useResource(studyLibrary());
  const [kept, setKept] = useState<string[]>(own);
  if (res.error && !res.data) return <div className="s3-fail">Could not load your topics. <button className="s3-btn" onClick={() => void res.refresh()}>Retry</button></div>;
  if (!res.ready) return <div className="s3-dim">Loading…</div>;
  const rows = (res.data ?? []).filter((m) => !kept.includes(m.id));
  if (!rows.length) return <p className="s3-dim">All your topics are on the syllabus list.</p>;
  return (
    <div className="s3-weak">
      {rows.map((m) => (
        <Row key={m.id} m={m} options={(lib.data ?? []).find((s) => s.id === m.subject_id)?.upper ?? (lib.data ?? []).find((s) => s.id === m.subject_id)?.topics ?? []}
          onDone={() => void res.refresh()} onOwn={() => { keepOwn(m.id); setKept(own()); }} />
      ))}
    </div>
  );
}

function Row({ m, options, onDone, onOwn }: { m: TopicMatch; options: { id: string; name: string }[]; onDone: () => void; onOwn: () => void }) {
  const [to, setTo] = useState(m.suggest?.id ?? "");
  const [busy, setBusy] = useState(false);
  const list = options.filter((o) => o.id !== m.id);
  if (m.suggest && !list.some((o) => o.id === m.suggest!.id)) list.unshift(m.suggest);
  const match = async () => {
    setBusy(true);
    try { await api.studyMapTopic(m.id, to); toast(`${m.name} is now part of ${list.find((o) => o.id === to)?.name ?? "that topic"}.`); onDone(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="s3-card s3-urow">
      <div><b>{m.name}</b>{m.suggest ? <span className="s3-dim"> looks like {m.suggest.name}</span> : <span className="s3-dim"> has no close match</span>}</div>
      <div className="s3-row">
        <label className="s3-pick">Same as
          <select value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="">Pick a syllabus topic</option>
            {list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
        <button className="s3-btn s3-main" disabled={!to || busy} onClick={match}>Match</button>
        <button className="s3-btn" disabled={busy} onClick={onOwn}>Keep as my own topic</button>
      </div>
    </div>
  );
}
