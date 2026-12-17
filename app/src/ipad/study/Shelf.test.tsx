import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { shelfGroups } from "../../lib/shelf";
import { ShelfView } from "./Shelf";

const S = [{ id: "s1", name: "Chemistry", color: "#d9984a" }, { id: "s2", name: "Physics", color: "#5b9fb8" }];
const now = new Date("2026-12-14T20:00:00+08:00");
const nbs = [
  { id: "a", subject_id: "s1", topic_id: "t1", topic: "Mole concept", title: "Moles practice", updated: "2026-12-14T19:00:00+08:00", pages: 3 },
  { id: "b", subject_id: "s1", topic_id: "", topic: "", title: "Loose ends", updated: "2026-12-12T10:00:00+08:00", pages: 1 },
  { id: "c", subject_id: "s2", topic_id: "t2", topic: "Kinematics", title: "Graphs", updated: "2026-12-13T10:00:00+08:00", pages: 2 },
];
const noop = () => {};
type R = { id: string; subject_id: string; topic_id: string; topic: string; title: string; updated: string; pages?: number; items?: number };
const view = (kind: "notebook" | "board", items: R[] = nbs) =>
  renderToStaticMarkup(<ShelfView kind={kind} groups={shelfGroups(items, S)} now={now} onOpen={noop} onEdit={noop} onNew={noop} />);

describe("the notebook shelf", () => {
  it("shows each subject, then each topic, with the notebooks under it", () => {
    const html = view("notebook");
    const order = ["Chemistry", "Mole concept", "Moles practice", "No topic yet", "Loose ends", "Physics", "Kinematics", "Graphs"].map((s) => html.indexOf(s));
    expect(order.every((x) => x >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("says how much is in each and when it was last written in", () => {
    const html = view("notebook");
    expect(html).toContain("3 pages");
    expect(html).toContain("1 page");
    expect(html).toContain("1 h ago");
    expect(html).toContain('aria-label="Open Moles practice"');
    expect(html).toContain('aria-label="Rename or move Moles practice"');
  });
  it("offers a new notebook right inside each topic", () => {
    expect(view("notebook")).toContain('aria-label="New notebook in Mole concept"');
  });
  it("invites the first notebook when there are none", () => {
    const html = view("notebook", []);
    expect(html).toContain("No notebooks yet");
    expect(html).toContain("New notebook");
  });
  it("counts items on a board instead of pages", () => {
    const html = view("board", nbs.map(({ pages, ...r }) => ({ ...r, items: pages * 4 })));
    expect(html).toContain("12 items");
    expect(html).toContain('aria-label="New board in Kinematics"');
    expect(view("board", [])).toContain("No boards yet");
  });
});

describe("a board's card in the gallery", () => {
  it("shows a picture of what is on the board when there is one (his ask, 18 Dec 2026)", async () => {
    const { BoardCover } = await import("./Shelf");
    const html = renderToStaticMarkup(<BoardCover title="Rates" src="data:image/jpeg;base64,AAA" />);
    expect(html).toContain('class="shf-cover board pic"');
    expect(html).toContain('src="data:image/jpeg;base64,AAA"');
    expect(html).toContain('alt=""');
  });
  it("keeps the drawn cover while the picture loads, or for an empty board", async () => {
    const { BoardCover } = await import("./Shelf");
    expect(renderToStaticMarkup(<BoardCover title="Rates" src="" />)).toBe('<span class="shf-cover board" aria-hidden="true"><b></b><em>Rates</em></span>');
  });
  it("uses the cover it is given for each board", () => {
    const html = renderToStaticMarkup(<ShelfView kind="board" groups={shelfGroups(nbs.map((b) => ({ ...b, items: 3 })), S)} now={now} onOpen={noop} onEdit={noop} onNew={noop}
      cover={(it) => <i className="probe">{it.id}</i>} />);
    expect(html.match(/class="probe"/g)?.length).toBe(3);
  });
});
