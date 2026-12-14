import "./study3.css";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { pageImage } from "../lib/resources";
import { invalidate, useResource } from "../lib/store";
import { toast } from "../lib/toast";
import type { StudyCard } from "../lib/types";

const ACCEPT = "image/png,image/jpeg,image/webp";

/** Crisp diagram preview for a card, with click-to-zoom lightbox (stopPropagation so it never flips the card). */
export function CardImage({ imageId, alt = "Card diagram" }: { imageId?: string | null; alt?: string }) {
  const [zoom, setZoom] = useState(false);
  if (!imageId) return null;
  return <CardImageInner imageId={imageId} alt={alt} zoom={zoom} setZoom={setZoom} />;
}

function CardImageInner({ imageId, alt, zoom, setZoom }: { imageId: string; alt: string; zoom: boolean; setZoom: (z: boolean) => void }) {
  const res = useResource(pageImage(imageId));
  useEffect(() => {
    if (!zoom) return;
    const kd = (e: KeyboardEvent) => { if (e.key === "Escape") setZoom(false); };
    addEventListener("keydown", kd);
    return () => removeEventListener("keydown", kd);
  }, [zoom, setZoom]);

  if (!res.data) return null;
  return (
    <>
      <button
        type="button"
        className="s3-cimg"
        aria-label="Zoom card diagram"
        onClick={(e) => { e.stopPropagation(); setZoom(true); }}
      >
        <img src={res.data} alt={alt} draggable={false} />
      </button>
      {zoom && (
        <div className="s3-lightbox" role="dialog" aria-label="Diagram preview" onClick={(e) => { e.stopPropagation(); setZoom(false); }}>
          <img src={res.data} alt={alt} onClick={(e) => e.stopPropagation()} />
          <button type="button" className="s3-lb-x" aria-label="Close diagram" onClick={(e) => { e.stopPropagation(); setZoom(false); }}>×</button>
        </div>
      )}
    </>
  );
}

/** Inline attach / replace / remove diagram control for any existing card (draft or approved). */
export function CardImagePicker({ cardId, imageId, onChanged }: { cardId: string; imageId?: string | null; onChanged?: (c: StudyCard) => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      const c = await api.studyCardImage(cardId, { mime: file.type || "image/png", data: btoa(s) });
      invalidate("study");
      onChanged?.(c);
      toast("Card image updated.");
    } catch (e) { toast(String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true);
    try {
      const c = await api.studyEditCard(cardId, { image_id: "" });
      invalidate("study");
      onChanged?.(c);
      toast("Card image removed.");
    } catch (e) { toast(String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="s3-imgpick">
      <CardImage imageId={imageId} />
      <div className="s3-row">
        <button type="button" className="s3-btn" disabled={busy} onClick={() => pick.current?.click()}>
          {busy ? "Uploading…" : imageId ? "Replace image" : "Add image"}
        </button>
        {imageId && <button type="button" className="s3-btn" disabled={busy} onClick={() => void remove()}>Remove image</button>}
      </div>
      <input ref={pick} type="file" accept={ACCEPT} hidden aria-label="Upload card image" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}
