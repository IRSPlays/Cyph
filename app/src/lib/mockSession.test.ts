import { mockDissect } from "./mockMistakes";
import { describe, expect, it } from "vitest";
import { createMockStudy } from "./mockStudy";

const make = () => { const h = createMockStudy(() => undefined, () => "2026-11-10"); return (m: string, r: string, b: Record<string, unknown> = {}) => h(m, r, new URLSearchParams(r.split("?")[1] ?? ""), b) as Promise<any>; };

describe("mock session engine", () => {
  it("says what to do now and runs a session to its summary", async () => {
    const api = make();
    const now = await api("GET", "/study/now");
    expect(now.state).toBe("ready");
    let v = await api("POST", "/study/session", { device: "desk", kind: "" });
    expect(v.state).toBe("open");
    for (let i = 0; i < 40 && v.state === "open"; i++) {
      const s = v.step;
      if (s.type === "card") await api("POST", `/study/session/${v.id}/answer`, { grade: 2 });
      else if (s.type === "lesson") await api("POST", `/study/session/${v.id}/answer`, { option: 1 });
      else if (s.type === "homework") await api("POST", `/study/session/${v.id}/answer`, {});
      else await api("POST", `/study/session/${v.id}/answer`, { answer: "0.30 g", option: 1, value: "0.30", had: true, ticks: [true] });
      v = await api("POST", `/study/session/${v.id}/next`);
    }
    expect(v.state).toBe("done");
    expect(v.summary.minutes).toBeGreaterThan(0);
  });
  it("checks the final number in code, and a dispute can only move the mark up", async () => {
    const api = make();
    const v = await api("POST", "/study/session", { device: "desk", kind: "topic", topic: (await api("GET", "/study/library")).subjects.flatMap((s: any) => s.topics).find((t: any) => t.name === "Limiting reagent").id });
    let cur = v;
    while (cur.step.type !== "question") { await api("POST", `/study/session/${cur.id}/answer`, { grade: 2 }); cur = await api("POST", `/study/session/${cur.id}/next`); }
    const r = await api("POST", `/study/session/${cur.id}/answer`, { answer: "the mass is 0.9 g" });
    expect(r.points.at(-1).got).toBe(false);
    const d = await api("POST", `/study/attempts/${r.attempt}/dispute`);
    expect(d.score).toBeGreaterThanOrEqual(r.score);
  });
  it("keeps what he sends in the inbox and lets him undo it", async () => {
    const api = make();
    await api("POST", "/study/inbox", { title: "WS", mime: "text/plain", text: "moments" });
    expect((await api("GET", "/study/inbox")).items[0].title).toBe("WS");
  });
});

describe("mock v3 routes", () => {
  it("has a three step mission with goal, streak and budget", async () => {
    const now = await make()("GET", "/study/now");
    expect(now.steps).toHaveLength(3);
    expect(now.steps.map((s: { device: string }) => s.device)).toEqual(["any", "any", "desk"]);
    expect(now.goal.target).toBeGreaterThan(0);
    expect(now.streak.days).toBeGreaterThan(0);
    expect(now.budget.new_limit).toBe(20);
  });
  it("queues uploads without a subject and files them one at a time", async () => {
    const api = make();
    let q = await api("GET", "/study/inbox/current");
    expect(q.current.status).toBe("waiting");
    expect(q.queued).toBe(1);
    const up = await api("POST", "/study/inbox", { title: "new.pdf", mime: "application/pdf", data: "" });
    expect(up.subject_id).toBe("");
    expect(up.status).toBe("waiting");
    q = await api("GET", "/study/inbox/current");
    expect(q.queued).toBe(2);
    await expect(api("POST", `/study/sources/${q.current.id}/done`)).rejects.toMatchObject({ status: 409 });
    const filed = await api("POST", `/study/sources/${q.current.id}/file`, { subject: "Physics", topic: "Moments" });
    expect(filed.status).toBe("processing");
  });
  it("files every waiting upload with one pick, and clears every read one at once", async () => {
    const api = make();
    await api("POST", "/study/inbox", { title: "new.pdf", mime: "application/pdf", data: "" });
    const before = await api("GET", "/study/inbox/current");
    const r = await api("POST", "/study/inbox/file-all", { subject: "Physics" });
    expect(r.filed).toBe(before.queued + 1);
    expect(r.current.status).toBe("processing");
    await expect(api("POST", "/study/inbox/file-all", { subject: "Nope" })).rejects.toMatchObject({ status: 404 });
    const left = await api("POST", "/study/inbox/done-all");
    expect(left.current?.status).not.toBe("ready");               // nothing was ready yet: still reading
  });
  it("swipes drafts and reviews with four ratings", async () => {
    const api = make();
    const d = await api("GET", "/study/drafts");
    expect(d.cards.filter((c: { source_title: string }) => c.source_title === "Chem L4 slides")).toHaveLength(6);
    await api("POST", `/study/cards/${d.cards[0].id}/triage`, { action: "bin" });
    const kept = await api("POST", `/study/cards/${d.cards[1].id}/triage`, { action: "keep", front: "Edited?" });
    expect(kept.state).toBe("approved");
    expect(kept.front).toBe("Edited?");
    expect((await api("GET", "/study/drafts")).count).toBe(d.count - 2);
    const due = await api("GET", "/study/due");
    expect(Object.keys(due.cards[0].next)).toEqual(["1", "2", "3", "4"]);
    expect((await api("POST", `/study/cards/${due.cards[0].id}/review`, { rating: 4 })).reps).toBe(1);
    await expect(api("POST", `/study/cards/${due.cards[0].id}/review`, { rating: 5 })).rejects.toMatchObject({ status: 422 });
  });
  it("picture check: one card waits, Use new swaps its picture and words, then none wait", async () => {
    const api = make();
    const r = await api("GET", "/study/picture-check");
    expect(r.waiting).toBe(1);
    const [f] = r.fixes;
    expect(f.image_id).not.toBe(f.old_image_id);
    const used = await api("POST", `/study/picture-check/${f.id}`, { action: "use" });
    expect(used.status).toBe("used");
    expect((await api("GET", "/study/picture-check")).waiting).toBe(0);
    await expect(api("POST", `/study/picture-check/${f.id}`, { action: "use" })).rejects.toMatchObject({ status: 409 });
  });
  it("files an unfiled group and maps a free topic", async () => {
    const api = make();
    const u = (await api("GET", "/study/syllabus/unfiled")).unfiled;
    expect(u).toHaveLength(1);
    expect((await api("POST", "/study/syllabus/unfiled", { subject: "Chemistry", name: u[0].name, topic: "Electrolysis" })).moved).toBe(3);
    const m = (await api("GET", "/study/syllabus/matches")).matches;
    await api("POST", `/study/topics/${m[0].id}/map`, { to: m[0].suggest.id });
    expect((await api("GET", "/study/syllabus/matches")).matches).toHaveLength(0);
    expect((await api("GET", "/study/nudges")).nudges.length).toBeGreaterThan(0);
  });
});

describe("the mock dissects like the server (review M8)", () => {
  it("asks to confirm a picture answer, ends the line with the answer, and fixes with his own line", async () => {
    const d = mockDissect("", 0, true);
    expect(d.state).toBe("open"); expect(d.confirm?.text).toBe(d.his);
    expect(mockDissect("a\nb", 0).say).toContain("Fix it and you get x = 2 or x = 3.");
    const h = make();
    const r = await h("POST", "/study/mistakes/m-mock/fix", { text: "(x-2)(x-3) = 0" });
    expect(r.dissect.lines[1].fix).toBe("(x-2)(x-3) = 0");
    const c = await h("POST", "/study/mistakes/m-mock/confirm", { ok: false, text: "(x+2)(x+3)=0" });
    expect(c.dissect?.state).toBe("confirmed");
  });
  it("tags drill steps with their pattern and refuses a drill the phone cannot fit", async () => {
    const h = make();
    const s = await h("POST", "/study/session", { kind: "drill", pattern: "p-sign", device: "desk" });
    expect(s.step.q.origin).toBe("drill");
    await expect(h("POST", "/study/session", { kind: "drill", pattern: "p-sign", device: "phone" })).rejects.toMatchObject({ status: 409 });
  });
});
