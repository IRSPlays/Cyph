import "./study3.css";
import { useState } from "react";
import { api } from "../lib/api";
import { studyLibrary, studyUnfiled } from "../lib/resources";
import { useResource } from "../lib/store";
import { toast } from "../lib/toast";
import type { LibSubject, UnfiledGroup } from "../lib/types";

const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);

/** What landed on Unfiled, grouped by the name Cyph gave it. He picks the real topic and files the group in one go. */
export function Unfiled() {
  const res = useResource(studyUnfiled());
  const lib = useResource(studyLibrary());
  if (res.error && !res.data) return <div className="s3-fail">Could not load Unfiled. <button className="s3-btn" onClick={() => void res.refresh()}>Retry</button></div>;
  if (!res.ready) return <div className="s3-dim">Loading…</div>;
  const groups = res.data ?? [];
  if (!groups.length) return <p className="s3-dim">Nothing on Unfiled. Everything has a topic.</p>;
  return (
    <div className="s3-weak">
      {groups.map((g) => <Group key={g.subject_id + g.name} g={g} subject={(lib.data ?? []).find((s) => s.id === g.subject_id)} onFiled={() => void res.refresh()} />)}
    </div>
  );
}

function Group({ g, subject, onFiled }: { g: UnfiledGroup; subject?: LibSubject; onFiled: () => void }) {
  const [tid, setTid] = useState("");
  const [busy, setBusy] = useState(false);
  const topics = subject ? [...(subject.upper ?? subject.topics), ...(subject.lower ?? [])] : [];
  const file = async () => {
    setBusy(true);
    try { const r = await api.studyFileUnfiled(g.subject_id, g.name, tid); toast(`Filed ${r.moved} item${r.moved === 1 ? "" : "s"}.`); onFiled(); }
    catch (e) { toast(errText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="s3-card s3-urow">
      <div><b>{g.name}</b> <span className="s3-dim">· {g.count} item{g.count === 1 ? "" : "s"}{subject ? ` · ${subject.name}` : ""}</span></div>
      <div className="s3-row">
        <label className="s3-pick">Topic
          <select value={tid} onChange={(e) => setTid(e.target.value)}>
            <option value="">Pick a topic</option>
            {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <button className="s3-btn s3-main" disabled={!tid || busy} onClick={file}>File here</button>
      </div>
    </div>
  );
}
