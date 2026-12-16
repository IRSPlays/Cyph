import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { StudyNow } from "../lib/types";
import { MissionPath } from "./MissionPath";

const now = { state: "ready", kind: "normal", minutes: 8, headline: "Go.", steps: [{ kind: "cards", label: "Cards", sub: "", min: 5, count: 4, device: "any" }], session: null, session_device: null,
  weak: [], test: null, debrief: { done: false, open: false, result: null }, inbox: { today: 0, reading: 0, titles: [] }, homework: [], goal: { done: 0, target: 30, met: false }, streak: { days: 0, frozen: [], today_met: false },
  budget: { new_today: 0, new_limit: 25, new_left: 25, due: 0, overdue: 0, review_minutes: 0 }, flags: [], minutes_default: 15 } as unknown as StudyNow;

it("says it is getting ready after a tap, and cannot be tapped again", () => {
  const show = (busy: boolean) => renderToStaticMarkup(<MissionPath now={now} device="desk" busy={busy} onStart={() => {}} onResize={() => {}} />);
  expect(show(false)).not.toContain("Getting it ready");
  expect(show(true)).toMatch(/<button class="s3-go" disabled="">Getting it ready/);
});
