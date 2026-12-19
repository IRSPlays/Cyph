import "./study3.css";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { invalidate } from "../lib/store";
import { toast } from "../lib/toast";
import type { PictureFix } from "../lib/types";
import { Rich } from "../ui/Rich";
import { CardImage } from "./CardImage";

type Action = "use" | "keep" | "bin" | "retry";
const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);

/** One picture card at a time: the picture it has now beside the new one, and nothing changes until he taps. */
const cardPic = (id: string | null, alt: string): ReactNode => <CardImage imageId={id} alt={alt} />;

export function PictureCheckView({ fix, waiting, left, running, busy, onDecide, onRun, onDone, pic = cardPic }: {
  fix: PictureFix | null; waiting: number; left: number; running: boolean; busy: boolean;
  onDecide: (a: Action) => void; onRun: () => void; onDone: () => void; pic?: (id: string | null, alt: string) => ReactNode;
}) {
  if (!fix) return (
    <div className="s3-tri s3-tri-empty s3-pc">
      <p className="s3-h3">No pictures to check.</p>
      {running
        ? <p className="s3-dim">Cyph is cutting the pictures down to just the drawing. They land here as they are done.</p>
        : left > 0
          ? <><p className="s3-dim">{left} picture card{left === 1 ? "" : "s"} not looked at yet.</p><button className="s3-btn s3-main" disabled={busy} onClick={onRun}>Check them</button></>
          : <p className="s3-dim">Every picture card has been looked at.</p>}
      <button className="s3-btn" onClick={onDone}>Done</button>
    </div>
  );
  const bin = fix.verdict === "bin";
  const words = fix.front !== fix.old_front || fix.back !== fix.old_back;
  return (
    <div className="s3-tri s3-pc">
      <p className="s3-dim">{waiting} to check{fix.subject ? ` · ${fix.subject}` : ""}</p>
      <div className="s3-pc-pics">
        <figure><figcaption>Now</figcaption>{pic(fix.old_image_id, "The picture this card has now")}</figure>
        {bin
          ? <figure className="s3-pc-bin"><figcaption>Bin it?</figcaption><p>{fix.why}</p></figure>
          : <figure><figcaption>New</figcaption>{pic(fix.image_id, "The new picture")}</figure>}
      </div>
      {fix.rewrote && <p className="s3-pc-tag">New question and answer: the old answer was only a label on the picture.</p>}
      <div className="s3-pc-words">
        <div><span className="s3-dim">Front</span><Rich text={fix.front} />{words && fix.front !== fix.old_front && <s className="s3-dim"><Rich text={fix.old_front} /></s>}</div>
        <div><span className="s3-dim">Back</span><Rich text={fix.back} />{words && fix.back !== fix.old_back && <s className="s3-dim"><Rich text={fix.old_back} /></s>}</div>
      </div>
      {fix.problems.length > 0 && <ul className="s3-pc-warn">{fix.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>}
      <div className="s3-pc-acts">
        {!bin && <button className="s3-btn s3-main" disabled={busy} onClick={() => onDecide("use")}>Use new</button>}
        <button className="s3-btn" disabled={busy} onClick={() => onDecide("keep")}>Keep old</button>
        <button className={"s3-btn" + (bin ? " s3-main" : "")} disabled={busy} onClick={() => onDecide("bin")}>Bin</button>
        <button className="s3-btn" disabled={busy} onClick={() => onDecide("retry")}>Try again</button>
      </div>
    </div>
  );
}

export function PictureCheck({ onDone }: { onDone: () => void }) {
  const [data, setData] = useState<{ fixes: PictureFix[]; waiting: number; left: number; running: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => { try { setData(await api.pictureCheck()); } catch (e) { toast(`Could not load the picture check: ${errText(e)}`); } };
  useEffect(() => { void load(); }, []);
  // while Cyph works through the cards, look again every 5 s
  useEffect(() => {
    if (!data?.running) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [data?.running]);
  if (!data) return <div className="s3-dim">Loading the picture check…</div>;
  const decide = async (a: Action) => {
    const f = data.fixes[0];
    if (!f) return;
    setBusy(true);
    try {
      await api.pictureCheckDecide(f.id, a);
      if (a === "retry") toast("Cut again. Have a look.");
      invalidate("study");
      await load();
    } catch (e) { toast(`Could not do that: ${errText(e)}`); }
    finally { setBusy(false); }
  };
  const run = async () => { setBusy(true); try { await api.pictureCheckRun(); await load(); } catch (e) { toast(`Could not start: ${errText(e)}`); } finally { setBusy(false); } };
  return <PictureCheckView fix={data.fixes[0] ?? null} waiting={data.waiting} left={data.left} running={data.running} busy={busy} onDecide={(a) => void decide(a)} onRun={() => void run()} onDone={onDone} />;
}
