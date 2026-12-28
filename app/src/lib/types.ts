export interface Settings {
  /** the server's home-network and internet addresses, and the one in use */
  lan?: string;
  public?: string;
  using?: string;
  paired: boolean;
  host: string;
  device_name: string;
  fp: string;
  device_id: string;
}

export interface PlanEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  time: string | null; // HH:MM, Singapore time
  start: string;
  duration_min: number | null;
  kind: string;
  status: string;
  notes: string;
  project: string;
  repeat: string;
}

export interface PlanResponse {
  start: string;
  days: number;
  events: PlanEvent[];
}

/** What the planner returns after a write: the event, and which other events it overlaps. */
export interface PlanWrite {
  event: PlanEvent;
  conflicts: { id: string; title: string; time: string }[];
}

export interface DayResponse {
  date: string;
  events: PlanEvent[];
  note: string;
}

export interface EventInput {
  title: string;
  date: string;
  time?: string | null;
  duration_min?: number | null;
  kind?: string;
  notes?: string;
  project?: string;
  repeat?: string;
  days?: string[];
  until?: string | null;
}

export interface MemoryFileInfo {
  key: string;
  file: string;
  heading: string;
  used: number;
  cap: number;
}

export interface MemoryFile {
  key: string;
  entries: string[];
  used: number;
  cap: number;
}

export interface MemoryChange {
  n: number;
  t: string;
  source: string;
  file: string;
  action: "add" | "replace" | "remove" | "undo" | "rewrite";
  old: string | null;
  new: string | null;
  undone: boolean;
  undo_of?: number;
}

export interface MemoryProposal {
  id: string;
  file: string; // user | memory | people (decided by `about`)
  /** what it is about: him, person, pet, project, place or cyph; older proposals have none */
  about?: "him" | "person" | "pet" | "project" | "place" | "cyph";
  /** the person's or pet's name, when it is about one */
  who?: string;
  text: string;
  why: string;
  t: number;
}

/** An entry that left a memory file (replaced, removed or merged away). Kept, and can be restored. */
export interface MemoryArchiveItem {
  file: string; // user | memory | people
  n: number;
  text: string;
  why: string; // replace | remove | merged | undo
  source: string;
  t: string;
}

/** Who answers the apps' chat: the PC's model (lfm3) while the PC is on and allowed, else the cloud model
 *  (OpenRouter's free models on the server, or Gemini where there is no OpenRouter key). Older servers say "gemini". */
export interface BrainStatus {
  mode: "auto" | "gemini" | "local";
  pc_up: boolean;
  chat: "lfm3" | "cloud" | "gemini";
  /** "pc" | "openrouter" | "gemini" (missing on older servers) */
  provider?: string;
  /** full name, e.g. "Nemotron 3.5 VL (free, OpenRouter)" */
  model: string;
  /** what the lights show, e.g. "Nemotron" (missing on older servers) */
  short?: string;
  /** who answered the last message ("" before the first one) */
  last: "lfm3" | "cloud" | "gemini" | "";
  last_model?: string;
}

export interface MemoryOverview {
  daily_today: number;
  daily_yesterday: number;
  imports: number;
  sessions: number;
  /** entries that were replaced, removed or merged away: kept, never deleted */
  archived?: number;
  snapshots?: number;
  /** how the last nightly review went; null when it never ran */
  digest?: { last_run: string; applied?: number; refused?: number; archived?: number; merged?: number } | null;
}

export interface DeviceRow {
  id: string;
  name: string;
  kind: string;
  created: number;
  last_seen: number | null;
  revoked: boolean;
}

export interface ProactiveSettings {
  enabled: boolean;
  morning_brief: string;
  evening_nudge: string;
  heads_up_min: number;
  quiet: [string, string];
  school: [string, string];
  max_unanswered: number;
}

/** A picture on its way to Cyph: base64 JPEG `data` for the wire, `url` (data: URL) for showing it. */
export interface Pic {
  mime: string;
  data: string;
  url: string;
}

export interface HistoryMessage {
  role: "user" | "assistant";
  text: string;
  src: string; // "tg", "app" or ""
  t: number;
}

/** Messages from the server's /chat WebSocket (docs/core-api.md) plus three the Rust layer adds. */
export type ClientEvent =
  | { type: "ready"; device: string }
  /** the other window of this device sent this (the main window and the companion are one device, so the server does not relay it) */
  | { type: "mirror"; text: string; images?: number }
  | { type: "delta"; text: string }
  | { type: "event"; name: string; ok: boolean; summary: string }
  | { type: "final"; text: string }
  | { type: "error"; message: string }
  | { type: "busy" }
  | { type: "pong" }
  | { type: "disconnected"; reason: string }
  | { type: "unpaired" };

export interface ArmExpr {
  name: string;
  secs: number;
  passive: boolean;
}
/** What the PC's arm agent last reported (all optional: the server keeps only what the agent sent). */
export interface ArmDance {
  on: boolean;
  /** "music": locked to what the PC is playing; "beat": its own clock; "wait": standing still until music plays */
  src?: "beat" | "music" | "wait";
  /** song mode: the song the arm is dancing off (its beat map) */
  song?: string | null;
  bpm?: number;
  /** beats since it started counting, when this state was sent (the fraction is where in the beat it is) */
  beats?: number;
  move?: string | null;
  /** the song's part: "chill" in an intro or a breakdown (the kicks dropped out); move "drop" = the beat just dropped */
  section?: "chill" | "build" | "groove";
  /** in a build-up: beats until the predicted drop */
  drop_in?: number | null;
  /** the music's spectrum, low to high, 0..1 each (~10 a second), for the visualizer */
  bands?: number[];
  /** how hard the song is, 0 (funky) .. 1 (phonk) */
  energy?: number | null;
  /** the output it hears the music on, and how clear the beat is (0..1) */
  device?: string;
  conf?: number;
}

export interface ArmState {
  joints?: number[];
  mode?: "calm" | "alive" | "manual";
  mood?: string;
  estop?: boolean;
  backend?: string;
  real?: boolean;
  fps?: number;
  tracking?: boolean;
  camera?: boolean;
  held?: string[];
  speaking?: boolean;
  expressions?: ArmExpr[];
  /** the agent runs with no arm plugged in: the body is a stand-in, so only voice, the face and the camera are real */
  noarm?: boolean;
  voice?: VoiceState;
  /** the job the arm is doing by itself (Gemini Robotics-ER 2 watching the camera and driving the joints) */
  brain?: { state: "idle" | "running" | "done" | "failed" | "stopped"; goal?: string; last?: string; msg?: string; calls?: number; secs?: number };
  /** dance mode on the PC: the beat it dances to (its own, or the music the PC is playing) and where in it it is */
  dance?: ArmDance;
  /** false while the arm is unplugged or not answering and the agent is trying to get it back */
  arm_ok?: boolean;
  /** agent to server round trip, ms */
  rtt_ms?: number;
  /** waypoints waiting in the controller's stream buffer, and how many times the controller dropped out */
  queued?: number;
  resets?: number;
  /** the controller's own report (real arm only). It has no feedback from the servos: `pos` is where it is driving each one. */
  ctrl?: { pos?: number[]; tgt?: number[]; torque?: boolean; moving?: boolean; free?: number; uptime_ms?: number };
  /** the camera on the agent, and where it sees a person (x, y in -1..1 across the image) */
  cam?: {
    state?: "off" | "opening" | "live" | "error";
    fps?: number;
    w?: number;
    h?: number;
    stereo?: boolean;
    det?: string;
    bright?: number;
    motion?: number;
    dist_cm?: number;
    person?: { x: number; y: number };
  };
}
export interface VoiceCfg {
  on: boolean;
  mode: "always" | "ptt";
  barge_in: boolean;
  sleep_after_min: number;
  volume: number;
  speed: number;
  voice: string;
  end_silence: number;
  mic: string;
  speaker: string;
}
/** What the PC's voice is doing. `state` is one of off, idle (listening), hearing, thinking, speaking, asleep. */
export interface VoiceState {
  state?: "off" | "idle" | "hearing" | "thinking" | "speaking" | "asleep";
  on?: boolean;
  mode?: "always" | "ptt";
  asleep?: boolean;
  ptt?: boolean;
  level?: number;
  stt?: string;
  tts?: string;
  mic?: string;
  speaker?: string;
  err?: string;
  cfg?: VoiceCfg;
  /** Realtime Mode on the PC (absent when it has never been on) */
  rt?: { phase: "off" | "loading" | "live"; screen: boolean; muted: boolean; who: "you" | "him" | "quiet"; text: string; since?: number; err?: string; ended?: string };
  voices?: { id: string; name: string }[];
  devices?: { mics?: string[]; speakers?: string[] };
}
/** One camera frame, as a data: URL, with its age at the server when it was pulled. */
export interface ArmFrame {
  seq: number;
  age_ms: number;
  url: string;
  /** set when pulling frames failed: why */
  error?: string;
}
export interface ArmLogItem {
  t: number;
  level: "info" | "warn" | "error" | "mood";
  text: string;
}
export interface ArmSnapshot {
  connected: boolean;
  agent: string;
  state: ArmState;
  log?: ArmLogItem[];
}
export type ArmCommand =
  | { cmd: "express"; name: string }
  | { cmd: "joint"; index: number; angle: number }
  | { cmd: "gripper"; action: "open" | "close"; force?: "gentle" | "firm" | "max" }
  | { cmd: "mode"; mode: "calm" | "alive" | "manual" }
  | { cmd: "estop"; on: boolean }
  | { cmd: "track"; on: boolean }
  | { cmd: "recenter" }
  | { cmd: "pet" | "wake" | "stop" }
  | { cmd: "demo"; names?: string[] }
  | { cmd: "look"; dir: "left" | "right" | "up" | "down" | "center" }
  | { cmd: "gesture"; name: "nod" | "shake" | "chomp" | "flap" | "wag" }
  | { cmd: "speak" | "listen"; on: boolean }
  /** dance mode: on (re-sent every few seconds as a keepalive) with a tempo and whether to follow the PC's music; or one move */
  | { cmd: "dance"; on?: boolean; bpm?: number; music?: boolean; wait?: boolean; move?: string; song?: string | null; pos?: number; lag?: number }
  | { cmd: "voice"; on: boolean }
  /** Talk: on starts recording, off sends it (cancel: throw it away). screen: from the minimized window, may bring a screenshot */
  | { cmd: "ptt"; on: boolean; cancel?: boolean; screen?: boolean }
  | { cmd: "voice_cfg"; set: Partial<VoiceCfg> }
  | { cmd: "voice_test" | "sleep" | "task_stop" }
  /** have the PC speak this (mood tags and markdown are dropped) */
  | { cmd: "say"; text: string }
  | { cmd: "rt"; on?: boolean; screen?: boolean; muted?: boolean }
  | { cmd: "task"; goal: string };

/** Messages from the /events WebSocket. */
export type SyncEvent =
  | { type: "ready"; device: string; id: string }
  | { type: "changed"; what: string }
  | { type: "chat"; from: string; device: string; ev: ChatRelay }
  | ({ type: "arm" } & ArmSnapshot)
  | ({ type: "arm_event" } & ArmLogItem)
  | { type: "pong" }
  | { type: "disconnected"; reason: string }
  | { type: "unpaired" };

/** One piece of a chat turn that another device started. */
export type ChatRelay =
  | { type: "user"; text: string; images?: number }
  | { type: "delta"; text: string }
  | { type: "event"; name: string; ok: boolean; summary: string }
  | { type: "final"; text: string }
  | { type: "error"; message: string };

export interface ApiError {
  status: number;
  detail: string;
}

/* ---- Study ---- */
export interface StudySubject { id: string; name: string; color: string }
export interface StudyToday {
  subjects: (StudySubject & { due: number; drafts: number; approved: number })[];
  stats: StudyStats;
  weak: { id: string; name: string; weakness: number; subject_id: string }[];
  tests: StudyTest[];
}
export interface StudyStats { approved: number; drafts: number; suspended: number; due: number; reviewed_today: number; streak: number; retention: number | null; reviews_30d: number }
export interface StudySource { id: string; subject_id: string; title: string; kind: "pdf" | "photo" | "text"; file_id: string; status: "processing" | "ready" | "failed"; error: string; created: string }
export interface StudyOutputs { clean_notes?: string; summary?: string; key_terms?: string; study_guide?: string; likely_questions?: string }
export interface StudyNoteRow { id: string; subject_id: string; source_id: string | null; title: string; kind: string; updated: string; topic_id: string | null; topic: string | null; preview: string }
export interface StudyNote extends StudyNoteRow { body: string }
export interface StudyCard { id: string; subject_id: string; topic_id: string | null; topic: string | null; note_id: string | null; front: string; back: string; image_id: string | null; state: "draft" | "approved" | "suspended"; due: string; interval: number; ease: number; reps: number; lapses: number }
/** Picture check: a picture card's picture cut again to just the drawing, waiting for him to choose. */
export interface PictureFix { id: string; card_id: string; image_id: string | null; old_image_id: string | null; verdict: "keep" | "bin"; why: string; front: string; back: string; old_front: string; old_back: string; problems: string[]; rewrote: boolean; status: string; subject: string | null; created: string }
export interface StudyTopic { id: string; subject_id: string; name: string; cards: number; notes: number; weakness: number }
export interface StudyTest { id: string; subject_id: string; title: string; date: string; plan_event_id: string | null; topics: string[]; blocks: { id: string; date: string }[] }
export interface StudyHit { note_id: string; title: string; text: string; score: number }
export interface StudyHint { step: number; stage: "restate" | "nudge" | "first_step" | "solution"; text: string; last: boolean; cites: { n: number; note_id: string; title: string }[] }
export interface StudyQuestion { id: string; subject_id: string; kind: string; question: string; marks: number; topic: string }
export interface StudyMarked { score: number; marks: number; feedback: string; next: string }
export interface StudyAttempt { id: string; subject_id: string; topic: string | null; kind: string; prompt: string; score: number; max: number; feedback: string; at: string }
export interface InkStroke { c: string; w: number; pts: number[][]; k?: string }
export interface StudyPageRef { id: string; idx: number; background: string; image_id?: string }
export interface StudyNotebook { id: string; subject_id: string | null; title: string; updated: string; topic_id?: string; topic?: string; pages: StudyPageRef[] }
export interface StudyPage { id: string; notebook_id: string; idx: number; background: string; strokes: InkStroke[]; kind: "notes" | "blurt"; topic_id: string; image_id?: string }
/** The Tutor: one chat about one question. Cyph's turns are worked out on the server, a step at a time; the app asks how it is going. */
export interface TutorThread { id: string; subject_id: string | null; subject: string; title: string; created: string; updated: string; state: "run" | "done" | "error" | "stopped"; solved: boolean }
export interface TutorStep { k: "read" | "solve" | "check" | "again"; state: "now" | "done"; /** how many lines, or which one */ n?: number }
export interface TutorLine { t: string; mark: "ok" | "wrong" | "stuck" | "" }
export interface TutorBody {
  question: string; solution: string; answer: string; verdict: string; lines: TutorLine[]; why_title: string; why: string; step: string; done: boolean;
  cite: { note_id: string; title: string; quote: string } | null;
}
export interface TutorTurn {
  id: string; who: "me" | "cyph"; want: string; text: string; pics: string[]; /** empty until he has answered */ body: Partial<TutorBody>;
  steps: TutorStep[]; state: "run" | "done" | "error" | "stopped"; error: string; created: string;
}
export interface TutorChat { id: string; subject_id: string | null; subject: string; title: string; created: string; updated: string; turns: TutorTurn[] }
export interface BoardItem { id: string; kind: "stroke" | "text" | "sticky" | "shape" | "connector" | "image" | "pdf_page" | "link"; x: number; y: number; w: number; h: number; data: Record<string, unknown> }
export interface StudyBoard { id: string; subject_id: string | null; title: string; updated: string; topic_id?: string; topic?: string; items: BoardItem[] }
/** Cyph looking at a board: at what was circled, or at all of it a part at a time. It runs on the server; the app asks how it is going. */
export interface LookPart { x: number; y: number; w: number; h: number; state: "wait" | "now" | "done" | "lost" }
export interface LookFind { note: string; of: string[]; x: number; y: number; w: number; h: number }
export type LookAsk = "check" | "explain" | "own" | "next";
export interface Look { id: string; board: string; ask: LookAsk; state: "run" | "done" | "error" | "stopped"; reply: string; note: string; error: string; finds: LookFind[]; parts: LookPart[]; /** how many it is reading a second time */ again: number; unsure: number }
/** A board as the shelf lists it: no items, only how many. */
export interface StudyBoardRow { id: string; subject_id: string | null; title: string; updated: string; topic_id?: string; topic?: string; items?: number }
/** Rename, move to a subject, or file under a topic (a topic id, or a name made if new). Only what is given changes. */
export interface ShelfEdit { title?: string; subject?: string; topic?: string }

// ---- study: the session engine
export type Strength = "new" | "weak" | "okay" | "solid";
export interface WeakTopic { id: string; name: string; subject: string; label: Strength; score: number | null; test: string }
export interface Homework { id: string; subject: string; subject_id: string; title: string; due: string; done: number }
export interface DebriefResult { topics: { subject: string; topic: string; state: "solid" | "shaky" | "missed"; gap: string }[]; cards: number; done: boolean }
export interface StudyNow {
  state: "empty" | "ready" | "open" | "done" | "idle";
  kind: string;
  minutes: number;
  headline: string;
  steps: MissionStep[];
  session: string | null;
  session_device: string | null;
  weak: WeakTopic[];
  test: { id: string; title: string; subject: string; date: string; days: number } | null;
  debrief: { done: boolean; open: boolean; result: DebriefResult | null };
  inbox: { today: number; reading: number; titles: string[] };
  homework: Homework[];
  goal: Goal;
  streak: Streak;
  budget: Budget;
  flags: { topic_id: string; name: string; reason: string }[];
  minutes_default: number;
  notes: { quiet: boolean; unchecked: number; gaps: number; pages: number; subjects: string[] };
  roots?: RootTrace[];
  root_checks?: RootCheck[];
}
export interface MissionStep { kind: "cards" | "questions" | "homework" | "paragraph" | "retry" | "notes" | "drill"; label: string; sub: string; min: number; count: number; device: "any" | "desk" | "ipad" }
export interface Budget { new_today: number; new_limit: number; new_left: number; due: number; overdue: number; review_minutes: number; today_left?: number; today_done?: number; minutes_left?: number; later?: number }
export interface Goal { done: number; target: number; met: boolean }
export interface Streak { days: number; frozen: string[]; today_met: boolean }
export interface DraftCard extends StudyCard { source_title: string }
export interface StuckCard { id: string; front: string; back: string; topic: string; image_id: string | null; explain: string; simpler: { front: string; back: string } | null }
export interface DueCard extends StudyCard { next: Record<"1" | "2" | "3" | "4", number> }
export type ImportMode = "notes" | "flow" | "exam" | "board";
export interface InboxReceipt {
  summary: string; drafts: number; questions: number; topic: string; missing: string[];
  notebook?: { id: string; title: string; pages: number; skipped: number } | null;
  exam?: { score: number | null; max: number | null; mistakes: number; weak_topics: string[] } | null;
  board?: { id: string; title: string; pages: number; skipped?: number } | null;
}
export interface InboxFile { id: string; title: string; kind: string; status: "waiting" | "processing" | "ready" | "failed"; error: string; subject: string; subject_id: string | null; topic_id: string | null; receipt?: InboxReceipt }
export interface InboxCurrent { current: InboxFile | null; queued: number; done_today: number }
export interface UnfiledGroup { subject_id: string; name: string; count: number }
export interface TopicMatch { id: string; name: string; subject_id: string; code?: string; suggest: { id: string; name: string } | null }
export interface Nudge { key: string; at: string; kind: "nudge"; title: string; text: string }
export interface MarkPoint { point: string; got: boolean | null; quote: string; why: string; checked?: boolean; marks?: number }
export interface StepResult {
  grade?: number; rating?: number; correct?: boolean; answer?: number; explain?: string; attempt?: string; mode?: string; score?: number; max?: number;
  points?: MarkPoint[]; headline?: string; unsure?: boolean; slip?: string; tag?: string; had?: boolean; ticked?: number; of?: number; done?: boolean;
  /** The first wrong line of a wrong full-mode answer; absent when the answer was not dissected, null when nothing is shown. */
  dissect?: Dissect | null;
}
// ---- study: question dissection and the mistake notebook (server: dissect.py view, mistakes.py patterns)
export interface DissectLine { n: number; text: string; ok: boolean | null; box: [number, number, number, number] | null; fix?: string }
export interface RootView {
  skill: string; name: string; subject: string; topic_id: string; topic: string;
  level: "lower" | "upper"; state: "asked" | "confirmed" | "cleared"; ask: string | null; from_topic: string;
}
export interface RootTrace { topic_id: string; name: string; skill: string; from: string; level: "lower" | "upper" }
export type RootCheck = RootView & { mistake_id: string };
export interface Dissect {
  mistake: string; line: number; lines: DissectLine[]; his: string; right: string; why: string; etype: string; label: string; skill: string;
  checked: "sympy" | "units" | "sigfigs" | "balance" | "model" | string;
  confirm: { text: string; conf: number } | null; state: "open" | "confirmed" | "fixed";
  pattern: { id: string; name: string; week: number; subjects: string[] }; say: string;
  root?: RootView | null;
}
export interface MistakePattern {
  id: string; name: string; etype: string; label: string; subjects: string[]; weeks: number[]; count: number; recent: number; last: string;
  trend: "still" | "fading"; example: { mistake: string; question: string; his: string; right: string };
  drill: { state: "none" | "ready" | "done"; id: string | null };
}
export interface SessionQ {
  id: string; text: string; marks: number; origin: "source" | "cyph" | "drill"; ref: string; source: string; key: string; figure: string | null;
  topic: string; topic_id: string; subject: string; mode: "quick" | "full" | "plan" | "paragraph"; why: string;
  ask?: string; options?: string[]; final_label?: string; unit?: string; plan?: string[]; checklist?: string[];
  /** his board working from the last time this question came up */
  last_work?: string;
}
export interface SessionStep {
  type: "card" | "lesson" | "question" | "paragraph" | "homework";
  result: StepResult | null;
  gone?: boolean;
  card?: { id: string; front: string; back: string; topic: string; subject: string; why: string; image_id: string | null; next?: Record<"1" | "2" | "3" | "4", number> };
  topic?: string; subject?: string; why?: string;
  lesson?: { example: { problem: string; steps: string[] }; ask: string; options: string[]; source: string };
  q?: SessionQ; retry?: boolean; hints?: string[];
  homework?: Homework;
}
export interface SessionSummary { minutes: number; moved: { id: string; name: string; was: Strength; now: Strength; score: number | null }[]; next: string; headline: string; cards: number; good: number }
export interface SessionView {
  id: string; kind: string; device: string; state: "open" | "done" | "ended"; pos: number; total: number; types: string[]; headline: string;
  step?: SessionStep; summary?: SessionSummary | null;
}
export interface DebriefOut extends DebriefResult { id: string; turns: { who: "you" | "cyph"; text: string }[]; ask: string; receipt?: { drafts: number; flagged: string[]; marks_changed: number } }
export interface InboxItem { id: string; title: string; kind: string; status: string; error: string; created: string; subject: string; subject_id: string; topic: string; note_id: string | null; cards: number; questions: number }
export interface LibTopic { id: string; subject_id: string; name: string; code?: string; subject: string; color: string; cards: number; questions: number; notes: number; score: number | null; label: Strength; why?: string | null }
export interface LibSubject { id: string; name: string; color: string; score: number | null; label: Strength; due: number; topics: LibTopic[]; upper?: LibTopic[]; lower?: LibTopic[] }
export interface TopicDetail extends Omit<LibTopic, "notes"> {
  slip: string; record: string; rules: string[]; errors?: Record<string, number>;
  notes: { id: string; title: string; updated: string }[];
  card_list: { id: string; front: string; back: string; state: string; due: string }[];
  question_list: { id: string; text: string; origin: string; ref: string; marks: number }[];
}
export interface DisputeOut { changed: boolean; score: number; max: number; points: MarkPoint[]; headline: string }

/** Where marks were lost, in his words: "careless 3, units 2". */
export const errorLine = (e?: Record<string, number>): string =>
  Object.entries(e ?? {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${({ concept: "not understood", careless: "careless", units: "units", accuracy: "rounding", command: "command word", method: "method" } as Record<string, string>)[k] ?? k} ${n}`).join(", ");

// ---- study: notes check (the server's view of a checked page; boxes are in page units, PAGE_W x PAGE_H)
export type CheckState = "unchecked" | "queued" | "reading" | "done" | "failed" | "empty" | "needs_subject" | "needs_topic";
export interface CheckLine { n: number; text: string; box: [number, number, number, number]; conf: number; mark: "ok" | "unsure" | "wrong" | "none"; guess: string; fix: string; point: number | null }
export interface CheckMissing { i: number; point: string; slide: number | null }
export interface PageCheck {
  page_id: string; state: CheckState; topic_id: string; topic: string; kind: "notes" | "blurt"; changed: boolean; error: string;
  lines: CheckLine[]; missing: CheckMissing[]; solid: { i: number; point: string }[];
  covered: number; total: number; cards: number; subject: string; short: string;
}
export interface CheckSummary { state: CheckState; topic: string; covered: number; total: number; gaps: number; unsure: number; changed: boolean }
export interface NotesPage { page_id: string; notebook_id: string; notebook: string; subject_id: string | null; subject: string; short: string; idx: number; kind: "notes" | "blurt"; updated: string; check: CheckSummary | null }
export interface NotesPages { quiet: boolean; pages: NotesPage[] }

/** A pair of cards Cyph merged in the night: the card kept (now holding both), and the one merged into it. */
export interface CardMerge { id: string; at: string; kept: { id: string; front: string; back: string } | null; gone: { front: string; back: string } }

/** A chapter in Cyph's notes: a topic with imports, and whether Cyph has written its note yet. */
export interface Chapter { topic_id: string; topic: string; subject_id: string; subject: string; color: string; sources: number; edited: boolean; ready: boolean; updated: string | null; /** the note's first lines, plain text */ first?: string; /** where its note is: queued behind others, being written, ready */ state?: "queued" | "writing" | "ready" | "failed" | "waiting" }
/** One chapter of Cyph's notes. "writing" while the model writes it; poll until "ready". */
export interface ChapterNote { topic_id: string; topic: string; state: "queued" | "writing" | "ready" | "failed" | "empty"; error?: string; body: string; edited: boolean; sources: string[]; updated: string | null }
