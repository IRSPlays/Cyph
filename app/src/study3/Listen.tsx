import "./study3.css";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { studyLibrary } from "../lib/resources";
import { useResource } from "../lib/store";
import { toast } from "../lib/toast";
import { say, stopSaying } from "../lib/voiceOut";

interface RunThrough {
  id: string;
  subject: string;
  topic: string;
  title: string;
  chapters: { title: string; script: string }[];
  created: string;
}

/** Hands-free audio run-through player for revision briefings. */
export function Listen() {
  const lib = useResource(studyLibrary());
  const subjects = lib.data ?? [];
  const [sub, setSub] = useState("");
  const [list, setList] = useState<RunThrough[]>([]);
  const [cur, setCur] = useState<RunThrough | null>(null);
  const [chIdx, setChIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = () => {
    void api.studyListenList().then((r) => {
      setList(r.runthroughs);
      if (!cur && r.runthroughs.length) setCur(r.runthroughs[0]);
    }).catch(() => {});
  };

  useEffect(() => {
    load();
    return () => { stopSaying(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const generate = async () => {
    const sid = sub || subjects[0]?.id;
    if (!sid || busy) return;
    setBusy(true);
    try {
      const rt = await api.studyListenGenerate(sid);
      setList((p) => [rt, ...p]);
      setCur(rt);
      setChIdx(0);
      setPlaying(false);
      stopSaying();
    } catch (e) { toast(String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  const playChapter = (rt: RunThrough, idx: number) => {
    const ch = rt.chapters[idx];
    if (!ch) return;
    stopSaying();
    setChIdx(idx);
    setPlaying(true);
    say(`${ch.title}. ${ch.script}`);
  };

  const togglePlay = () => {
    if (!cur) return;
    if (playing) {
      stopSaying();
      setPlaying(false);
    } else {
      playChapter(cur, chIdx);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="pc-hd">
        <p>Spoken revision briefings from your notes and weak spots</p>
        <h2>Audio <i>run-throughs</i></h2>
      </div>

      <div className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="s3-chips">
          {subjects.map((s) => (
            <button key={s.id} className={"s3-chip" + ((sub || subjects[0]?.id) === s.id ? " s3-on" : "")} style={{ ["--c" as string]: s.color }} onClick={() => setSub(s.id)}>{s.name}</button>
          ))}
        </div>
        <div className="s3-row">
          <button className="s3-go" disabled={busy || !subjects.length} onClick={() => void generate()}>
            {busy ? "Writing briefing…" : "Make audio run-through"}
          </button>
        </div>
      </div>

      {cur && (
        <div className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="s3-row s3-between">
            <div>
              <small className="s3-dim">{cur.subject}{cur.topic ? ` · ${cur.topic}` : ""}</small>
              <p className="s3-h3">{cur.title}</p>
            </div>
            <button className={playing ? "s3-btn s3-main" : "s3-go"} onClick={togglePlay}>
              {playing ? "Stop" : "Play chapter"}
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {cur.chapters.map((ch, i) => (
              <button key={i} type="button" onClick={() => playChapter(cur, i)}
                style={{
                  textAlign: "left", padding: "10px 12px", borderRadius: 12, cursor: "pointer",
                  border: i === chIdx ? "1px solid var(--s3-ne)" : "1px solid var(--s3-ln2)",
                  background: i === chIdx ? "rgba(93,255,122,.08)" : "rgba(255,255,255,.02)",
                  color: "var(--s3-tx)",
                }}>
                <strong style={{ fontSize: 13 }}>{i + 1}. {ch.title}</strong>
                <p className="s3-dim" style={{ marginTop: 4, fontSize: 12.5, lineHeight: 1.45 }}>{ch.script}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {list.length > 1 && (
        <div className="s3-chips">
          {list.map((rt) => (
            <button key={rt.id} className={"s3-chip" + (cur?.id === rt.id ? " s3-on" : "")} onClick={() => { stopSaying(); setPlaying(false); setCur(rt); setChIdx(0); }}>
              {rt.title}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
