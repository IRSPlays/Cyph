/* Cyph's line over a page ("Pick a board, or…") stays only a short while, then gets out of the way (his ask,
   18 Dec 2026, every page). It comes back only when he has something new to say. */
import { useEffect, useRef, useState } from "react";

export const STUDY_LINE_MS = 15000;

/** Shows each new key for `ms`, then reports null. The same key again keeps it hidden. */
export function brief(onChange: (key: string | null) => void, ms = STUDY_LINE_MS) {
  let last = "", timer: ReturnType<typeof setTimeout> | undefined;
  return {
    show(key: string) {
      if (key === last) return;
      last = key;
      clearTimeout(timer);
      if (!key) return onChange(null);
      onChange(key);
      timer = setTimeout(() => onChange(null), ms);
    },
    stop() { clearTimeout(timer); last = ""; },              // a remount starts the line's 15 seconds again, never leaves it up
  };
}

/** True while the line with this key is still in its 15 seconds. */
export function useBriefly(key: string, ms = STUDY_LINE_MS): boolean {
  const [shown, setShown] = useState<string | null>(null);
  const b = useRef<ReturnType<typeof brief> | null>(null);
  if (!b.current) b.current = brief(setShown, ms);
  useEffect(() => { b.current!.show(key); }, [key]);
  useEffect(() => () => b.current!.stop(), []);
  return !!key && shown === key;
}
