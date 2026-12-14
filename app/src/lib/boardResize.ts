/* Resizing a board item from its bottom-right corner, and how imported text looks. Pictures keep their shape (like
   Freeform); text, stickies and shapes stretch freely. Nothing gets smaller than a finger can grab. */
const MIN = 60;

export function resizeTo<T extends { kind: string; w: number; h: number }>(it: T, w0: number, h0: number, dx: number, dy: number): T {
  if (it.kind === "image" || it.kind === "pdf_page") {
    const s = Math.max((w0 + dx) / w0, (h0 + dy) / h0, MIN / Math.max(w0, h0));     // the longer side stays grabbable
    return { ...it, w: Math.round(w0 * s), h: Math.round(h0 * s) };
  }
  return { ...it, w: Math.max(MIN, Math.round(w0 + dx)), h: Math.max(MIN / 2, Math.round(h0 + dy)) };
}

/** A text box from an import carries the page's font size and weight; one he typed has the default look. */
export function textLook(data: Record<string, unknown> | undefined): { fontSize?: number; fontWeight?: number; doc: boolean } {
  const size = Number(data?.size);
  if (!size) return { doc: false };
  return { fontSize: size, fontWeight: data?.bold ? 700 : 400, doc: true };
}
