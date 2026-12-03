/** Which model answers the chat right now (the PC's LFM3, or the server's cloud model), for the status lights on every
 *  app. The label comes from the server, so it always names the model actually in use. The PC can come and go without
 *  the server telling anyone, so this is asked again every little while, and after each reply. */
import { useEffect } from "react";
import { useChatState } from "./chatStore";
import { brainRes } from "./resources";
import { useResource } from "./store";
import type { BrainStatus } from "./types";

const EVERY_MS = 20_000;

export interface BrainLight {
  /** "lfm3" | "cloud", or "" until the first answer */
  who: "lfm3" | "cloud" | "";
  /** short label for the light: the model's name */
  label: string;
  /** led colour class: "" green, "o" amber, "x" off */
  tone: "" | "o" | "x";
  title: string;
}

function shortOf(b: BrainStatus): string {
  if (b.short) return b.short;
  if (b.chat === "lfm3") return "LFM3";
  return (b.model || "Cloud").split(/[\s(]/)[0];
}

export function brainLight(b: BrainStatus | undefined, failed: boolean): BrainLight {
  if (!b) return { who: "", label: failed ? "UNKNOWN" : "…", tone: "x", title: "Asking the server which model answers" };
  const lastName = b.last_model || (b.last === "lfm3" ? "LFM3 on your PC" : b.last ? b.model : "");
  const last = lastName ? ` The last answer came from ${lastName}.` : "";
  const label = shortOf(b).toUpperCase();
  if (b.chat === "lfm3") {
    return { who: "lfm3", label, tone: "", title: `Chat is answered by ${b.model} on your PC. Plans, reminders, memory and the arm go to the server's model.${last}` };
  }
  const why = b.mode === "gemini" ? "Mode is set to cloud only." : b.pc_up ? "" : "Your PC's model is not reachable (PC off, or Cyph not running on it).";
  return { who: "cloud", label, tone: "o", title: `Chat is answered by ${b.model}. ${why}${last}`.replace(/\s+/g, " ").trim() };
}

export function useBrain(): BrainLight {
  const r = useResource(brainRes());
  const chat = useChatState();
  const replies = chat.messages.filter((m) => m.role === "cyph" && !m.streaming).length;
  useEffect(() => {
    const t = setInterval(() => void r.refresh(), EVERY_MS);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (replies) void r.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replies]);
  return brainLight(r.data, !!r.error);
}
