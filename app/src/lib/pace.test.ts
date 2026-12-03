import { describe, expect, it } from "vitest";
import type { Message } from "./chat";
import { cutBody, paceMessages } from "./pace";

const cyph = (text: string): Message => ({ id: 2, role: "cyph", text });

describe("talk mode pacing", () => {
  it("shows whole words only and keeps the mood tag", () => {
    expect(cutBody("[happy] Hello there my friend", 0)).toBe("[happy]");
    expect(cutBody("[happy] Hello there my friend", 3)).toBe("[happy]");        // inside "Hello": nothing yet
    expect(cutBody("[happy] Hello there my friend", 5)).toBe("[happy] Hello");
    expect(cutBody("[happy] Hello there my friend", 8)).toBe("[happy] Hello");
    expect(cutBody("[happy] Hello there my friend", 11)).toBe("[happy] Hello there");
    expect(cutBody("[happy] Hello there my friend", 999)).toBe("[happy] Hello there my friend");
  });

  it("cuts only the newest answer, and nothing when there is no pace", () => {
    const list: Message[] = [{ id: 1, role: "user", text: "hi" }, cyph("[calm] One two three")];
    expect(paceMessages(list, null)).toBe(list);
    const cut = paceMessages(list, { shown: 3 });
    expect(cut[0]).toBe(list[0]);
    expect(cut[1].text).toBe("[calm] One");
    expect(cut[1].streaming).toBe(true);                    // the caret shows while he is still talking
    expect(paceMessages(list, { shown: 500 })).toBe(list);  // fully shown: untouched
  });

  it("works with no mood tag", () => {
    expect(cutBody("Just words here", 10)).toBe("Just words");
    expect(cutBody("Just words here", 8)).toBe("Just");
  });
});
