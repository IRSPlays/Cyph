import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({ api: { studyTriage: vi.fn(() => Promise.resolve({ ok: true })) } }));
vi.mock("../lib/resources", () => ({ studyDrafts: vi.fn() }));
vi.mock("../lib/store", () => ({ useResource: vi.fn(), invalidate: vi.fn() }));
vi.mock("../lib/toast", () => ({ toast: vi.fn() }));

import { api } from "../lib/api";
import { triageQueue } from "./Triage";

describe("triageQueue", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.mocked(api.studyTriage).mockClear(); });
  afterEach(() => { triageQueue.flush(); vi.useRealTimers(); });

  it("delays bin until undo window closes", () => {
    triageQueue.bin("c1");
    vi.advanceTimersByTime(3900);
    expect(api.studyTriage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(api.studyTriage).toHaveBeenCalledWith("c1", "bin");
  });
  it("undo cancels the bin", () => {
    triageQueue.bin("c2");
    expect(triageQueue.undo()).toBe("c2");
    vi.advanceTimersByTime(5000);
    expect(api.studyTriage).not.toHaveBeenCalled();
  });
  it("undo takes back only the latest bin", () => {
    triageQueue.bin("a"); triageQueue.bin("b");
    triageQueue.undo();
    vi.advanceTimersByTime(4100);
    expect(api.studyTriage).toHaveBeenCalledTimes(1);
    expect(api.studyTriage).toHaveBeenCalledWith("a", "bin");
  });
  it("flush sends pending bins on unmount", () => {
    triageQueue.bin("c3");
    triageQueue.flush();
    expect(api.studyTriage).toHaveBeenCalledWith("c3", "bin");
    vi.advanceTimersByTime(5000);
    expect(api.studyTriage).toHaveBeenCalledTimes(1);
  });
});

describe("mockStudy approve-all", () => {
  it("approves draft cards in mockStudy", async () => {
    const { createMockStudy } = await import("../lib/mockStudy");
    const call = createMockStudy(() => {}, () => "2026-12-14");
    const before = await call("GET", "/study/drafts", new URLSearchParams(), {}) as { count: number };
    expect(before.count).toBeGreaterThan(0);
    const res = await call("POST", "/study/cards/approve-all", new URLSearchParams(), {}) as { approved: number };
    expect(res.approved).toBe(before.count);
    const after = await call("GET", "/study/drafts", new URLSearchParams(), {}) as { count: number };
    expect(after.count).toBe(0);
  });
});
