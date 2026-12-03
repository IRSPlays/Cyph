/** Cyph napping (muted) as the main window and the companion window both show it. The mute itself is one pref shared by
 *  both windows (prefs.ts); this makes each window's face follow it: asleep while muted, woken when it ends or is undone. */
import { useEffect, useRef } from "react";
import type { CyphEngine } from "../face/engine";
import { isMuted, setPrefs, usePrefs } from "./prefs";

export const HOUR = 3600_000;

export function useNap(engine: CyphEngine | null): boolean {
  const muted = isMuted(usePrefs());
  const was = useRef(muted);
  useEffect(() => {
    if (engine) {
      if (muted) engine.setMood("sleepy", 90);
      else if (was.current) engine.poke(); // was napping a moment ago: wake up
    }
    was.current = muted;
  }, [engine, muted]);
  return muted;
}

/** One button, two jobs: puts him to sleep for `ms`, or wakes him if he is already napping. */
export const toggleNap = (muted: boolean, ms = HOUR) => setPrefs({ mutedUntil: muted ? 0 : Date.now() + ms });
