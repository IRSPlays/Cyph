// The server's internet address (data/core.json "public_address", reported by GET /health). Pair links carry it, so a
// device paired from the home PC still works away from home. Only a device that was paired on the LAN keeps the LAN IP.
import { useEffect, useState } from "react";
import { ipc } from "./ipc";
import type { Settings } from "./types";

let cached: Promise<string> | null = null;

export function publicAddress(): Promise<string> {
  cached ??= ipc
    .api<{ public?: string }>("GET", "/health")
    .then((r) => (r?.public ?? "").trim())
    .catch(() => ((cached = null), ""));
  return cached;
}

export function usePublicAddress(): string {
  const [pub, setPub] = useState("");
  useEffect(() => { void publicAddress().then(setPub); }, []);
  return pub;
}

/** the address a new device should be given: the internet one when the server has it */
export const pairHost = (conn: Settings | null, pub: string) => pub || conn?.host || "";

/** this device is on another address than the internet one (the LAN), and the server has an internet one */
export const offPublic = (conn: Settings | null, pub: string) => !!(conn?.paired && !(conn.lan && conn.public) && pub && conn.host && conn.host !== pub && "__TAURI_INTERNALS__" in window);

/** how the app is connected once it knows both addresses (it picks by itself), else "" */
export const via = (conn: Settings | null) => (!conn?.using || !conn.lan ? "" : conn.using === conn.lan ? "home Wi-Fi" : "internet");
