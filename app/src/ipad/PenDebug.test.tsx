import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PenDebugView } from "./PenDebug";

describe("Pencil diagnostics", () => {
  it("lists what Safari cut or the app dropped, newest first, with the time", () => {
    const html = renderToStaticMarkup(<PenDebugView events={[
      { t: Date.parse("2026-12-14T20:00:01+08:00"), kind: "cancel", type: "pen", note: "notebook: stroke cut short by Safari" },
      { t: Date.parse("2026-12-14T20:00:05+08:00"), kind: "drop", type: "touch", note: "the Pencil took over from a palm" },
    ]} />);
    expect(html.indexOf("took over")).toBeLessThan(html.indexOf("cut short"));
    expect(html).toContain("20:00:05");
    expect(html).toContain("pen");
  });
  it("says so when nothing went wrong yet", () => {
    expect(renderToStaticMarkup(<PenDebugView events={[]} />)).toContain("No cut strokes yet");
  });
});
