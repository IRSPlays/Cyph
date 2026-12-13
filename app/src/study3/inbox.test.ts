import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", () => ({ api: { inboxUpload: vi.fn(() => Promise.resolve({ id: "r1" })) } }));
vi.mock("../lib/resources", () => ({ inboxCurrent: vi.fn(), studyTopics: vi.fn(), studyUnfiled: vi.fn(), studyMatches: vi.fn(), studySubjects: vi.fn() }));
vi.mock("../lib/store", () => ({ useResource: vi.fn(), invalidate: vi.fn() }));
vi.mock("../lib/toast", () => ({ toast: vi.fn() }));
vi.mock("./Triage", () => ({ Triage: () => null }));
vi.mock("./CyphSays", () => ({ CyphSays: () => null }));

import { api } from "../lib/api";
import { toast } from "../lib/toast";
import { mimeOf, uploadAll } from "./InboxCard";

const f = (name: string, type = "", size = 10) => new File([new Uint8Array(size)], name, { type });

describe("uploadAll", () => {
  beforeEach(() => { vi.mocked(api.inboxUpload).mockClear(); vi.mocked(toast).mockClear(); });

  it("uploads every dropped file without a subject", async () => {
    await uploadAll([f("a.pdf"), f("b.pptx")]);
    expect(api.inboxUpload).toHaveBeenCalledTimes(2);
    expect(api.inboxUpload).toHaveBeenNthCalledWith(1, "a.pdf", "application/pdf", expect.any(String));
    expect(api.inboxUpload).toHaveBeenNthCalledWith(2, "b.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", expect.any(String));
  });
  it("sends one request at a time, in order", async () => {
    const seen: string[] = [];
    let open = 0, most = 0;
    vi.mocked(api.inboxUpload).mockImplementation(async (t: string) => { open++; most = Math.max(most, open); seen.push(t); await new Promise((r) => setTimeout(r, 5)); open--; return { id: t } as never; });
    await uploadAll([f("1.txt"), f("2.txt"), f("3.txt")]);
    expect(seen).toEqual(["1.txt", "2.txt", "3.txt"]);
    expect(most).toBe(1);
  });
  it("sends the bytes as base64", async () => {
    await uploadAll([new File(["hi"], "n.txt", { type: "text/plain" })]);
    expect(api.inboxUpload).toHaveBeenCalledWith("n.txt", "text/plain", "aGk=");
  });
  it("rejects files over 25 MB before upload", async () => {
    await uploadAll([f("huge.pdf", "application/pdf", 25 * 1024 * 1024 + 1)]);
    expect(api.inboxUpload).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/huge\.pdf.*25 MB/));
  });
  it("skips file types it cannot read", async () => {
    await uploadAll([f("song.mp3", "audio/mpeg"), f("ok.png", "image/png")]);
    expect(api.inboxUpload).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/song\.mp3/));
  });
  it("takes the type from the extension when the browser gives none", () => {
    expect(mimeOf(f("x.PPTX"))).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
    expect(mimeOf(f("y.jpg"))).toBe("image/jpeg");
    expect(mimeOf(f("z.bin"))).toBe("");
  });
});
