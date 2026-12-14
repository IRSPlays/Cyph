import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { studyLibrary } from "../../lib/resources";
import { useResource } from "../../lib/store";
import { toast } from "../../lib/toast";
import { Rich } from "../../ui/Rich";

export function Papers() {
  const lib = useResource(studyLibrary());
  const subjects = lib.data ?? [];
  const [sub, setSub] = useState("");
  const [mins, setMins] = useState(45);
  const [paper, setPaper] = useState<{ id: string; subject: string; minutes: number; total_marks: number; questions: { id: string; ref: string; topic: string; text: string; marks: number }[] } | null>(null);
  const [ans, setAns] = useState<Record<string, string>>({});
  const [left, setLeft] = useState(0);
  const [res, setRes] = useState<{ score: number; max: number; items: { id: string; ref: string; score: number; max: number; yours: string; key: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!paper || res) return;
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [paper, res]);

  const start = async () => {
    const sid = sub || subjects[0]?.id;
    if (!sid || busy) return;
    setBusy(true);
    try {
      const p = await api.studyExamStart(sid, mins);
      setPaper(p);
      setAns({});
      setRes(null);
      setLeft(p.minutes * 60);
    } catch (e) { toast(String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  const submit = async () => {
    if (!paper || busy) return;
    setBusy(true);
    try {
      setRes(await api.studyExamSubmit(paper.id, ans));
    } catch (e) { toast(String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  const mm = String(Math.floor(left / 60)).padStart(2, "0");
  const ss = String(left % 60).padStart(2, "0");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="pc-hd">
        <p>Timed mock papers from your question bank</p>
        <h2>Exam <i>mode</i></h2>
      </div>
      {!paper ? (
        <div className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="s3-chips">
            {subjects.map((s) => (
              <button key={s.id} className={"s3-chip" + ((sub || subjects[0]?.id) === s.id ? " s3-on" : "")} style={{ ["--c" as string]: s.color }} onClick={() => setSub(s.id)}>{s.name}</button>
            ))}
          </div>
          <div className="s3-row">
            <label className="s3-dim">Minutes
              <input className="s3-root-in" style={{ width: 84, marginLeft: 8 }} type="number" min={5} max={180} value={mins} onChange={(e) => setMins(Number(e.target.value))} />
            </label>
            <button className="s3-go" disabled={busy || !subjects.length} onClick={() => void start()}>{busy ? "Building…" : "Start timed paper"}</button>
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="s3-card s3-row s3-between">
            <span className="s3-h3">{paper.subject} · {paper.total_marks} marks</span>
            {!res ? <span style={{ fontVariantNumeric: "tabular-nums", color: left < 120 ? "var(--s3-co)" : "var(--s3-ne)" }}>{mm}:{ss}</span> : <span className="s3-h3">{res.score} / {res.max}</span>}
          </div>
          {paper.questions.map((q, i) => {
            const item = res?.items.find((x) => x.id === q.id);
            return (
              <div key={q.id} className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <small className="s3-dim">{q.ref || `Q${i + 1}`}{q.topic ? ` · ${q.topic}` : ""} · {q.marks}m</small>
                <Rich text={q.text} />
                {!res ? (
                  <textarea className="s3-root-in" rows={2} placeholder="Write your answer…" value={ans[q.id] ?? ""} onChange={(e) => setAns({ ...ans, [q.id]: e.target.value })} />
                ) : (
                  <div className="s3-dim">
                    <span>Score: {item?.score ?? 0}/{q.marks}</span>
                    {item?.key && <span style={{ marginLeft: 12 }}>Key: {item.key}</span>}
                  </div>
                )}
              </div>
            );
          })}
          <div className="s3-row">
            {!res ? <button className="s3-go" disabled={busy} onClick={() => void submit()}>{busy ? "Marking…" : "Submit paper"}</button>
              : <button className="s3-btn s3-main" onClick={() => setPaper(null)}>New paper</button>}
          </div>
        </div>
      )}
    </div>
  );
}
