import { useEffect, useState } from "react";
import { api } from "../../lib/api";

export function Coverage() {
  const [data, setData] = useState<{ covered: number; total: number; pct: number; topics: { id: string; name: string; level: string; cards: number; notes: number; questions: number; mastery: number | null; covered: boolean }[] } | null>(null);

  useEffect(() => {
    void api.studyCoverage().then(setData).catch(() => {});
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="pc-hd">
        <p>Notes, cards, and exam questions across every syllabus topic</p>
        <h2>Syllabus <i>coverage</i></h2>
      </div>
      {!data ? (
        <p className="s3-dim">Loading coverage…</p>
      ) : (
        <>
          <div className="s3-card s3-row s3-between">
            <span className="s3-h3">{data.covered} of {data.total} topics covered</span>
            <span style={{ fontFamily: "'Instrument Serif'", fontSize: 32, color: "var(--s3-ne)" }}>{data.pct}%</span>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 10 }}>
            {data.topics.map((t) => (
              <div key={t.id} className="s3-card" style={{ borderColor: t.covered ? "rgba(93,255,122,.35)" : "var(--s3-ln2)" }}>
                <div className="s3-row s3-between">
                  <strong style={{ fontSize: 13 }}>{t.name}</strong>
                  <small className="s3-dim">{t.level}</small>
                </div>
                <p className="s3-dim" style={{ marginTop: 6, fontSize: 11.5 }}>
                  {t.notes} notes · {t.cards} cards · {t.questions} Qs{t.mastery != null ? ` · ${t.mastery}%` : ""}
                </p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
