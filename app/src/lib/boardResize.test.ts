import { describe, expect, it } from "vitest";
import { resizeTo, textLook } from "./boardResize";

const pic = { id: "p", kind: "image", x: 0, y: 0, w: 400, h: 200, data: {} } as const;

describe("resizing a board item from its corner", () => {
  it("keeps a picture's shape, scaling by the larger pull", () => {
    expect(resizeTo(pic, 400, 200, 100, 10)).toMatchObject({ w: 500, h: 250 });
  });
  it("lets a text box change width and height freely", () => {
    expect(resizeTo({ ...pic, kind: "text" }, 400, 200, -100, 60)).toMatchObject({ w: 300, h: 260 });
  });
  it("never goes smaller than a finger can grab", () => {
    expect(resizeTo(pic, 400, 200, -1000, -1000)).toMatchObject({ w: 60, h: 30 });
  });
});

describe("imported text keeps its size and weight", () => {
  it("uses the page's font size and bold, and the default look otherwise", () => {
    expect(textLook({ size: 37, bold: true })).toEqual({ fontSize: 37, fontWeight: 700, doc: true });
    expect(textLook({})).toEqual({ doc: false });
  });
});
