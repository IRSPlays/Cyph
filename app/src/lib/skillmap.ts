import type { RootTrace, RootView } from "./types";

export function rootLine(r: RootView): string {
  if (r.state === "asked") return `Before I blame ${r.from_topic} for this: is it your ${r.name} (${r.subject})? Quick one.`;
  if (r.state === "confirmed") return `It starts in ${r.subject}: ${r.name}. It's in your next mission.`;
  return `Your ${r.name} is fine, so this one is about ${r.from_topic}.`;
}

export function rootTag(t: RootTrace): string {
  return `root of your ${t.from} slips`;
}

export function showLower(topicId: string, flagged: string[], roots: RootTrace[]): boolean {
  return flagged.includes(topicId) || roots.some((r) => r.topic_id === topicId);
}
