/** The things the server owns, as shared resources. Topic names match what the server's change feed sends. */
import { api } from "./api";
import { resource } from "./store";
import type { TutorChat } from "./types";

export const planRange = (start: string, days: number) =>
  resource(`plan:${start}:${days}`, ["plan"], async () => (await api.plan(start, days)).events);

export const dayNote = (date: string) => resource(`day:${date}`, ["day_notes"], async () => (await api.day(date)).note);

export const memoryFiles = () => resource("memory:files", ["memory"], async () => (await api.memoryFiles()).files);
export const memoryFile = (key: string) => resource(`memory:${key}`, ["memory"], () => api.memoryFile(key));
export const memoryLog = () => resource("memory:log", ["memory_log", "memory"], async () => (await api.memoryLog(80)).changes);

export const memoryArchiveRes = () => resource("memory:archive", ["memory_log", "memory"], async () => (await api.memoryArchive()).items);
export const memoryOverview = () => resource("memory:overview", ["memory"], () => api.memoryOverview());
export const proposalsRes = () => resource("memory:proposals", ["proposals", "memory"], async () => (await api.proposals()).proposals);

export const brainRes = () => resource("brain", ["settings"], () => api.brain());

export const settingsRes =() => resource("settings", ["settings"], async () => (await api.settings()).proactive);
export const devicesRes = () => resource("devices", ["devices"], async () => (await api.devices()).devices);

export const studyToday = () => resource("study:today", ["study", "plan"], () => api.studyToday());
export const studyNotes = (subject?: string) => resource(`study:notes:${subject ?? ""}`, ["study"], async () => (await api.studyNotes(subject)).notes);
export const studySources = (subject?: string) => resource(`study:sources:${subject ?? ""}`, ["study"], async () => (await api.studySources(subject)).sources);
export const studyChapters = (subject?: string) => resource(`study:chapters:${subject ?? ""}`, ["study"], async () => (await api.studyChapters(subject)).chapters);
export const studyStuck = () => resource("study:stuck", ["study"], async () => (await api.studyStuck()).cards);
export const studyMerges = () => resource("study:merges", ["study"], async () => (await api.studyMerges()).merges);
export const studyCards = (subject?: string, state?: string) => resource(`study:cards:${subject ?? ""}:${state ?? ""}`, ["study"], async () => (await api.studyCards(subject, state)).cards);
export const studyDue = (subject?: string) => resource(`study:due:${subject ?? ""}`, ["study"], async () => (await api.studyDue(subject, 100)).cards);
export const studyTopics = (subject?: string) => resource(`study:topics:${subject ?? ""}`, ["study"], () => api.studyTopics(subject));
export const studyAttempts = (subject?: string) => resource(`study:attempts:${subject ?? ""}`, ["study"], async () => (await api.studyAttempts(subject)).attempts);
export const studyNotebooks = () => resource("study:notebooks", ["study"], async () => (await api.studyNotebooks()).notebooks);
export const studyBoards = () => resource("study:boards", ["study"], async () => (await api.studyBoards()).boards);
export const studyNow = (device: string, minutes?: number) => resource(`study:now:${device}:${minutes ?? ""}`, ["study", "plan"], () => api.studyNow(device, minutes));
/** How many picture cards wait in the picture check, and how many are not looked at yet. */
export const pictureCheck = () => resource("study:picture-check", ["study"], async () => { const r = await api.pictureCheck(); return { waiting: r.waiting, left: r.left, running: r.running }; });
export const studyDrafts = (subject?: string) => resource(`study:drafts:${subject ?? ""}`, ["study"], async () => (await api.studyDrafts(subject)).cards);
export const inboxCurrent = () => resource("study:inbox:current", ["study"], () => api.inboxCurrent());
export const studyUnfiled = () => resource("study:unfiled", ["study"], async () => (await api.studyUnfiled()).unfiled);
export const studyNudges = () => resource("study:nudges", ["study"], async () => (await api.studyNudges()).nudges);
export const studyMatches = () => resource("study:matches", ["study"], async () => (await api.studyMatches()).matches);
export const studyInbox = () => resource("study:inbox", ["study"], async () => (await api.studyInbox()).items);
export const studyLibrary = () => resource("study:library", ["study"], async () => (await api.studyLibrary()).subjects);
export const tutorThreads = () => resource("study:tutor", ["study"], async () => (await api.tutorChats()).threads);
export const tutorThread = (id: string) => resource<TutorChat | null>(`study:tutor:${id}`, ["study"], async () => (id ? api.tutorChat(id) : null));
export const studyTopic = (id: string) => resource(`study:topic:${id}`, ["study"], () => api.studyTopic(id));
export const studyChecks = (days = 7) => resource(`study:checks:${days}`, ["study"], () => api.studyChecks(days));
export const studyMistakes = (subject?: string) => resource(`study:mistakes:${subject ?? ""}`, ["study"], () => api.studyMistakes(subject));
export const studyCheck = (pid: string) => resource(`study:check:${pid}`, ["study"], () => api.studyCheck(pid));
export const studyPageRes = (pid: string) => resource(`study:page:${pid}`, ["study"], () => api.studyPage(pid));
/** A board's picture for its gallery card; `stamp` (when it changed, how many items) asks again only after a change. */
export const boardPreview = (bid: string, stamp: string) => resource(`study:boardpv:${bid}:${stamp}`, [], async () => {
  const f = await api.studyBoardPreview(bid);
  return f.data ? `data:${f.mime};base64,${f.data}` : "";
});
export const pageImage = (fid: string) => resource(`study:file:${fid}`, [], async () => {
  const f = await api.studyFile(fid);
  return `data:${f.mime};base64,${f.data}`;
});
