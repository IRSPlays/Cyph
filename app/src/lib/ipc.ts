import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { mockIpc } from "./mockIpc";
import { webIpc } from "./webIpc";
import type { ArmFrame, ClientEvent, Pic, Settings, SyncEvent } from "./types";

export interface Ipc {
  getSettings(): Promise<Settings>;
  pair(link: string, name: string): Promise<Settings>;
  unpair(): Promise<Settings>;
  /** move this device to another address of the same server (the LAN or the internet tunnel) */
  setHost(host: string): Promise<Settings>;
  api<T>(method: string, path: string, body?: unknown): Promise<T>;
  /** POST `body` and hand each chunk of the reply to `onChunk` as it arrives (speech audio). Rejects with {status, detail}
   *  like `api` on a non-2xx reply; aborting `signal` resolves quietly and drops any later chunk. */
  apiStream(path: string, body: unknown, onChunk: (b: Uint8Array) => void, signal?: AbortSignal): Promise<void>;
  chatConnect(): Promise<void>;
  chatSay(text: string, images?: Pic[], study?: { mode: "study"; subject: string }): Promise<void>;
  /** a screenshot (base64 JPEG) of this PC when the words point at the screen and no private window is in front; else null */
  screenFor(text: string): Promise<string | null>;
  chatDisconnect(): Promise<void>;
  onChat(cb: (e: ClientEvent) => void): Promise<() => void>;
  eventsConnect(): Promise<void>;
  eventsDisconnect(): Promise<void>;
  onSync(cb: (e: SyncEvent) => void): Promise<() => void>;
  /** which sockets are up now (a window that starts late missed their `ready`) */
  linkStatus(): Promise<{ chat: boolean; events: boolean }>;
  /** pull the arm's camera and call `cb` for each frame; the returned function stops it. Frames only exist while someone pulls. */
  armWatch(cb: (f: ArmFrame) => void): Promise<() => void>;
  /** where the companion draws things ([l, t, r, b] in CSS px): the rest of its window lets the mouse through */
  widgetHit(rects: number[][]): Promise<void>;
  /** the mouse went onto / off what the companion draws */
  onWidgetCursor(cb: (inside: boolean) => void): Promise<() => void>;
  widgetHide(): Promise<void>;
  /** bring the main window back, on `route` if given */
  showMain(route?: string): Promise<void>;
  quitApp(): Promise<void>;
  /** the companion window asked the main window to open a page */
  onNavigate(cb: (route: string) => void): Promise<() => void>;
}

const real: Ipc = {
  getSettings: () => invoke("get_settings"),
  pair: (link, name) => invoke("pair", { link, name }),
  unpair: () => invoke("unpair"),
  setHost: (host) => invoke("set_host", { host }),
  api: (method, path, body) => invoke("api", { method, path, body }),
  apiStream: async (path, body, onChunk, signal) => {
    if (signal?.aborted) return;
    let off = false;
    const channel = new Channel<number[]>();
    channel.onmessage = (a) => { if (!off && !signal?.aborted) onChunk(Uint8Array.from(a)); };
    const stop = () => { off = true; };
    signal?.addEventListener("abort", stop, { once: true });
    try {
      await invoke("api_stream", { path, body, onChunk: channel });
    } catch (e) {
      if (!signal?.aborted) throw e;
    } finally {
      off = true;
      signal?.removeEventListener("abort", stop);
    }
  },
  chatConnect: () => invoke("chat_connect"),
  chatSay: (text, images, study) => invoke("chat_say", { text, images: (images ?? []).map(({ mime, data }) => ({ mime, data })), mode: study?.mode ?? null, subject: study?.subject ?? null }),
  screenFor: (text) => invoke("screen_for", { text }),
  chatDisconnect: () => invoke("chat_disconnect"),
  onChat: (cb) => listen<ClientEvent>("chat", (e) => cb(e.payload)),
  eventsConnect: () => invoke("events_connect"),
  eventsDisconnect: () => invoke("events_disconnect"),
  onSync: (cb) => listen<SyncEvent>("sync", (e) => cb(e.payload)),
  linkStatus: () => invoke("link_status"),
  armWatch: async (cb) => {
    const off = await listen<ArmFrame>("arm_frame", (e) => cb(e.payload));
    await invoke("arm_watch_start");
    return () => {
      off();
      void invoke("arm_watch_stop");
    };
  },
  widgetHit: (rects) => invoke("widget_hit", { rects }),
  onWidgetCursor: (cb) => listen<boolean>("widget-cursor", (e) => cb(e.payload)),
  widgetHide: () => invoke("widget_hide"),
  showMain: (route) => invoke("show_main", { route: route ?? null }),
  quitApp: () => invoke("quit_app"),
  onNavigate: (cb) => listen<string>("navigate", (e) => cb(e.payload)),
};

/** `?mock` in the URL swaps in an in-memory fake, so the UI can be built and looked at in a plain browser. */
const useMock = typeof location !== "undefined" && new URLSearchParams(location.search).has("mock");
const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
/** Not the desktop app and not `?mock`: a browser (an iPad) talking to the server that served this page. */
export const ipc: Ipc = useMock ? mockIpc() : inTauri ? real : webIpc();
