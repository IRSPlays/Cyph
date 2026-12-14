import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EstopButton } from "./EstopButton";

describe("the arm's E-STOP", () => {
  it("stays on screen while he answers a question, as long as the arm is there", () => {
    const html = renderToStaticMarkup(<EstopButton on={false} present floating onPress={() => {}} />);
    expect(html).toContain("ip-estop float");
    expect(html).toContain("E-STOP");
  });
  it("shows RELEASE once pressed", () => {
    expect(renderToStaticMarkup(<EstopButton on present onPress={() => {}} />)).toContain("RELEASE");
  });
  it("does not float over a question when there is no arm to stop", () => {
    expect(renderToStaticMarkup(<EstopButton on={false} present={false} floating onPress={() => {}} />)).toBe("");
  });
});
