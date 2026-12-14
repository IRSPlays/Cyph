/* A page's check, and the two things he does to it (confirm a line, check it now), shared by the PC and the iPad. */
import { api } from "./api";
import { studyCheck } from "./resources";
import { invalidate, resource, useResource } from "./store";
import { toast } from "./toast";
import type { PageCheck } from "./types";

const errText = (e: unknown) => String((e as { detail?: string })?.detail ?? (e as Error)?.message ?? e);
const NO_CHECK = resource<PageCheck | null>("study:check:none", [], async () => null);
/** The selected page's check; with no page, an empty resource so the hook runs the same every render. */
export const useCheck = (pid: string | null) => useResource<PageCheck | null>(pid ? studyCheck(pid) : NO_CHECK);

/** Confirm an unsure line as he meant it, then let everything that shows the page refresh. */
export async function confirmLine(pid: string, n: number, text: string) {
  try { await api.studyConfirm(pid, n, text); invalidate("study"); } catch (e) { toast(errText(e)); }
}
/** Check a page now (also "Try again"). */
export async function checkNow(pid: string) {
  try { await api.studyCheckPage(pid); invalidate("study"); } catch (e) { toast(errText(e)); }
}
