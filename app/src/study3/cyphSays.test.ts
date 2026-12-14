import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/voiceOut", () => ({ say: vi.fn(), stopSaying: vi.fn() }));
vi.mock("../lib/voiceStore", () => ({ voice: { ptt: vi.fn() } }));
vi.mock("../ui/CyphCanvas", () => ({ CyphCanvas: () => null }));
vi.mock("../ui/TalkButton", () => ({ TalkButton: () => null }));

import { stopSaying } from "../lib/voiceOut";
import { setStudyVoice, studyVoiceOn } from "./CyphSays";

describe("study voice-out setting", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(stopSaying).mockClear();
  });

  it("defaults to on, persists off, and stops active speech when turned off", () => {
    expect(studyVoiceOn()).toBe(true);
    setStudyVoice(false);
    expect(studyVoiceOn()).toBe(false);
    expect(store.get("cyph.study.voice")).toBe("off");
    expect(stopSaying).toHaveBeenCalledTimes(1);

    setStudyVoice(true);
    expect(studyVoiceOn()).toBe(true);
    expect(store.get("cyph.study.voice")).toBe("on");
  });
});
