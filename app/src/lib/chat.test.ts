import { describe, expect, it } from "vitest";
import { chatReducer, initialChat, parseMood, type ChatState } from "./chat";
import type { ClientEvent } from "./types";

const server = (state: ChatState, msg: ClientEvent) => chatReducer(state, { kind: "server", msg });

describe("parseMood", () => {
  it("splits a leading mood tag from the text", () => {
    expect(parseMood("[happy] Hello there")).toEqual({ mood: "happy", body: "Hello there" });
  });
  it("shows nothing while the tag is still arriving", () => {
    expect(parseMood("[ha")).toEqual({ body: "" });
    expect(parseMood("[")).toEqual({ body: "" });
  });
  it("leaves untagged text alone, and only the first tag counts", () => {
    expect(parseMood("no tag")).toEqual({ body: "no tag" });
    expect(parseMood("[sad] a [b] c")).toEqual({ mood: "sad", body: "a [b] c" });
  });
});

describe("chatReducer", () => {
  it("adds the user's line and marks busy", () => {
    const s = chatReducer(initialChat, { kind: "user", text: "hi" });
    expect(s.messages.map((m) => [m.role, m.text])).toEqual([["user", "hi"]]);
    expect(s.busy).toBe(true);
  });

  it("builds one streaming reply out of deltas, then the final text replaces it", () => {
    let s = chatReducer(initialChat, { kind: "user", text: "hi" });
    s = server(s, { type: "delta", text: "[wave] He" });
    s = server(s, { type: "delta", text: "llo" });
    const streaming = s.messages.filter((m) => m.role === "cyph");
    expect(streaming).toHaveLength(1);
    expect(streaming[0].text).toBe("[wave] Hello");
    expect(streaming[0].streaming).toBe(true);
    expect(s.mood).toBe("wave");
    s = server(s, { type: "final", text: "[happy] Hello, Cypher!" });
    const cyph = s.messages.filter((m) => m.role === "cyph");
    expect(cyph).toHaveLength(1);
    expect(cyph[0].text).toBe("[happy] Hello, Cypher!");
    expect(cyph[0].streaming).toBeFalsy();
    expect(s.busy).toBe(false);
    expect(s.mood).toBe("happy");
  });

  it("records tool events in order between the text pieces", () => {
    let s = chatReducer(initialChat, { kind: "user", text: "add maths" });
    s = server(s, { type: "delta", text: "[proud] On it. " });
    s = server(s, { type: "event", name: "plan_add", ok: true, summary: "plan_add: Maths (2026-10-24 09:00)" });
    s = server(s, { type: "final", text: "[proud] On it. Done." });
    // the final text replaces the streaming reply in place, so the order stays user, cyph, event
    expect(s.messages.map((m) => m.role)).toEqual(["user", "cyph", "event"]);
    expect(s.messages[1].text).toBe("[proud] On it. Done.");
  });

  it("an error ends the turn and is shown", () => {
    let s = chatReducer(initialChat, { kind: "user", text: "hi" });
    s = server(s, { type: "error", message: "Cyph could not answer just now." });
    expect(s.busy).toBe(false);
    expect(s.messages.at(-1)).toMatchObject({ role: "system", text: "Cyph could not answer just now." });
  });

  it("tracks the connection", () => {
    let s = server(initialChat, { type: "ready", device: "PC" });
    expect(s.connected).toBe(true);
    s = server(s, { type: "disconnected", reason: "x" });
    expect(s.connected).toBe(false);
    s = server(s, { type: "unpaired" });
    expect(s.messages.at(-1)?.role).toBe("system");
  });

  it("busy from the server is explained, takes back the dropped message and does not stick", () => {
    const s = server(chatReducer(initialChat, { kind: "user", text: "hi" }), { type: "busy" });
    expect(s.messages.map((m) => m.role)).toEqual(["system"]);
    expect(s.busy).toBe(false);
  });

  it("a dropped connection closes a half-streamed reply", () => {
    let s = chatReducer(initialChat, { kind: "user", text: "hi" });
    s = server(s, { type: "delta", text: "[happy] he" });
    s = server(s, { type: "disconnected", reason: "x" });
    expect(s.messages.some((m) => m.streaming)).toBe(false);
    expect(s.busy).toBe(false);
  });

  it("says so when the connection drops before the answer, and stays quiet when idle", () => {
    const waiting = server(chatReducer(initialChat, { kind: "user", text: "hi" }), { type: "disconnected", reason: "x" });
    expect(waiting.messages.at(-1)?.role).toBe("system");
    const idle = server(server(initialChat, { type: "ready", device: "PC" }), { type: "disconnected", reason: "x" });
    expect(idle.messages).toHaveLength(0);
  });

  it("a message sent from the other window of this device marks a turn in flight here too", () => {
    let s = server(initialChat, { type: "mirror", text: "hi from the main window", images: 2 });
    expect([s.busy, s.messages[0].role, s.messages[0].text, s.messages[0].imgs]).toEqual([true, "user", "hi from the main window", 2]);
    s = server(s, { type: "final", text: "[happy] hello" });
    expect(s.busy).toBe(false);
  });

  it("the window that sent a message does not show it twice when the mirror reaches it too", () => {
    let s = chatReducer(initialChat, { kind: "user", text: "hello" });
    s = server(s, { type: "mirror", text: "hello" });
    expect(s.messages.filter((m) => m.role === "user")).toHaveLength(1);
  });

  it("keeps your pictures when the server's copy of the chat replaces ours", () => {
    const pic = "data:image/jpeg;base64,AA";
    let s = chatReducer(initialChat, { kind: "user", text: "what is this?", pics: [pic] });
    s = server(s, { type: "final", text: "[smug] A pen." });
    s = chatReducer(s, { kind: "history", messages: [
      { role: "user", text: "what is this? [sent a photo]", src: "app", t: 1 },
      { role: "assistant", text: "[smug] A pen.\n\nA nice one.", src: "app", t: 2 },
    ] });
    expect(s.messages[0].pics).toEqual([pic]);
    expect(s.messages[0].text).toBe("what is this?");           // the server's note is not shown as text
    expect(s.messages[1].text).toBe("[smug] A pen.\n\nA nice one."); // and a reply keeps its paragraphs
  });

  it("shows a picture count for photos sent from somewhere else, and does not mix two photo messages up", () => {
    const s = chatReducer(initialChat, { kind: "history", messages: [
      { role: "user", text: "look [sent 3 photos]", src: "tg", t: 1 },
      { role: "user", text: "look [sent a photo]", src: "tg", t: 2 },
    ] });
    expect([s.messages[0].imgs, s.messages[1].imgs, s.messages[0].pics]).toEqual([3, 1, undefined]);
  });

  it("keeps the pictures a device sent on its message", () => {
    const s = chatReducer(initialChat, { kind: "user", text: "look", pics: ["data:image/jpeg;base64,AA"] });
    expect(s.messages[0].pics).toEqual(["data:image/jpeg;base64,AA"]);
  });
});

describe("duplicate messages", () => {
  it("ignores our own turn echoed back by the events feed", () => {
    let s = chatReducer(initialChat, { kind: "user", text: "hi" });
    s = chatReducer(s, { kind: "relay", device: "Phone", ev: { type: "user", text: "hi", images: 0 } });
    expect(s.messages.filter((m) => m.role === "user")).toHaveLength(1);
  });
  it("still shows another device's identical message", () => {
    let s = chatReducer(initialChat, { kind: "server", msg: { type: "final", text: "ok" } });
    s = chatReducer(s, { kind: "relay", device: "PC", ev: { type: "user", text: "hi", images: 0 } });
    expect(s.messages.filter((m) => m.role === "user")).toHaveLength(1);
  });
  it("collapses a doubled message in the server history", () => {
    const h = [{ role: "user", text: "yo", t: 100 }, { role: "user", text: "yo", t: 101 }, { role: "assistant", text: "hey", t: 102 }] as never;
    expect(chatReducer(initialChat, { kind: "history", messages: h }).messages).toHaveLength(2);
  });
});
