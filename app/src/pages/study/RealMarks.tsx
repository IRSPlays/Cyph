import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { studyLibrary } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";

export function RealMarks() {
  const lib = useResource(studyLibrary());
  const subjects = lib.data ?? [];
  const [data, setData] = useState<{ avg_pct: number | null; marks: { id: string; subject: string; topic: string | null; title: string; score: number; max: number; at: string }[] } | null>(null);
  const [sub, setSub] = useState("");
  const [title, setTitle] = useState("");
  const [score, setScore] = useState("");
  const [max, setMax] = useState("40");
  const [busy, setBusy] = useState(false);

  const load = () => { void api.studyRealMarks().then(setData).catch(() => {}); };
  useEffect(load, []);

  const add = async () => {
    const sid = sub || subjects[0]?.id;
    if (!sid || !title.trim() || !score || !max || busy) return;
    setBusy(true);
    try {
      await api.studyAddRealMark(sid, title.trim(), Number(score), Number(max));
      setTitle(""); setScore("");
      load();
    } catch (e) { toast(String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="pc-hd">
        <p>Actual school tests & graded exam papers</p>
        <h2>Real <i>marks</i></h2>
      </div>
      <div className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <p className="s3-h3">Log a test mark</p>
        <div className="s3-row" style={{ flexWrap: "wrap", gap: 8 }}>
          <select className="s3-root-in" value={sub || subjects[0]?.id || ""} onChange={(e) => setSub(e.target.value)}>
            {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <input className="s3-root-in" placeholder="Paper title (e.g. WA2)" value={title} onChange={(e) => setTitle(e.target.value)} />
          <input className="s3-root-in" style={{ width: 80 }} type="number" placeholder="Score" value={score} onChange={(e) => setScore(e.target.value)} />
          <input className="s3-root-in" style={{ width: 80 }} type="number" placeholder="Max" value={max} onChange={(e) => setMax(e.target.value)} />
          <button className="s3-go" disabled={busy || !title.trim() || !score} onClick={() => void add()}>Log</button>
        </div>
      </div>

      {data && (
        <div className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="s3-row s3-between">
            <span className="s3-h3">History ({data.marks.length})</span>
            {data.avg_pct != null && <span style={{ fontFamily: "'Instrument Serif'", fontSize: 28, color: "var(--s3-ne)" }}>{data.avg_pct}% avg</span>}
          </div>
          {data.marks.map((m) => (
            <div key={m.id} className="s3-row s3-between" style={{ padding: "8px 0", borderTop: "1px solid var(--s3-ln2)" }}>
              <span><strong>{m.subject}</strong> · {m.title}{m.topic ? ` (${m.topic})` : ""}</span>
              <span style={{ fontVariantNumeric: "tabular-nums" }}>{m.score} / {m.max}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
