import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { toast } from "../../lib/toast";
import { Rich } from "../../ui/Rich";

export function PenPC() {
  const [items, setItems] = useState<{ text: string; latex: string; graph: string; svg: string; device: string; at: number }[]>([]);
  const [expr, setExpr] = useState("x**2 - 4");
  const [xMin, setXMin] = useState(-10);
  const [xMax, setXMax] = useState(10);
  const [svg, setSvg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () => {
    void api.studyPenRecent().then((r) => setItems(r.items)).catch(() => {});
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);

  const plot = async () => {
    if (!expr.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api.studyPenGraph(expr.trim(), xMin, xMax);
      setSvg(r.svg);
    } catch (e) { toast(String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div className="pc-hd">
        <p>Live handwriting from iPad & instant function graphs</p>
        <h2>Pen to <i>PC</i></h2>
      </div>

      <div className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <p className="s3-h3">Plot a graph</p>
        <div className="s3-row" style={{ flexWrap: "wrap", gap: 8 }}>
          <input className="s3-root-in" style={{ flex: "1 1 220px" }} value={expr} onChange={(e) => setExpr(e.target.value)}
            placeholder="y = f(x), e.g. x**2 - 4 or sin(x)" aria-label="Function expression" />
          <input className="s3-root-in" style={{ width: 80 }} type="number" value={xMin} onChange={(e) => setXMin(Number(e.target.value))} aria-label="x min" />
          <input className="s3-root-in" style={{ width: 80 }} type="number" value={xMax} onChange={(e) => setXMax(Number(e.target.value))} aria-label="x max" />
          <button className="s3-go" disabled={busy || !expr.trim()} onClick={() => void plot()}>{busy ? "Plotting…" : "Plot SVG"}</button>
        </div>
        {svg && <div style={{ marginTop: 8, overflow: "auto" }} dangerouslySetInnerHTML={{ __html: svg }} />}
      </div>

      <div className="s3-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="s3-row s3-between">
          <p className="s3-h3">Recent iPad pen clips</p>
          <button className="s3-btn" onClick={load}>Refresh</button>
        </div>
        {!items.length ? (
          <p className="s3-dim">Write on your iPad and send to PC — equations and diagrams appear here.</p>
        ) : (
          items.map((it, idx) => (
            <div key={idx} style={{ padding: 12, borderRadius: 12, border: "1px solid var(--s3-ln2)", background: "rgba(255,255,255,.03)" }}>
              <small className="s3-dim">{it.device}</small>
              <Rich text={it.latex ? `$$${it.latex}$$` : it.text} />
              {it.svg && <div style={{ marginTop: 8 }} dangerouslySetInnerHTML={{ __html: it.svg }} />}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
