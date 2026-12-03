/** Talk mode on the PC: the words of his answer appear while his voice says them. The voice runs in the PC's agent, which
 *  reports when he is speaking; this paces the text (pace.ts) from the moment the sound starts, at about the rate Sonic
 *  talks. If the sound never starts (no speaker, no voice) the text simply shows. Mounted once per window. */
import { useEffect, useRef } from "react";
import { useChatState } from "./chatStore";
import { setPace, SPEECH_CPS } from "./pace";
import { useVoice } from "./voiceStore";

const ARMED_MS = 60_000;      // Talk was pressed: the next answer that starts streaming within this long is spoken
const NO_SOUND_MS = 8_000;    // answer started, but no speech began: show the text
const TICK_MS = 60;

export function usePcPacer() {
  const { v } = useVoice();
  const chat = useChatState();
  const voiceRef = useRef(v);
  voiceRef.current = v;
  const armedAt = useRef(0);
  const target = useRef<{ since: number; t0: number } | null>(null);
  const streaming = chat.messages.some((m) => m.role === "cyph" && m.streaming);
  const streamingRef = useRef(streaming);
  streamingRef.current = streaming;
  const busyRef = useRef(chat.busy);
  busyRef.current = chat.busy;

  useEffect(() => {                                   // Talk pressed (here, in the other window, or F8)
    if (v.ptt || v.state === "hearing") armedAt.current = Date.now();
  }, [v.ptt, v.state]);

  useEffect(() => {                                   // an answer starts streaming right after a Talk: pace it
    if (!streaming || target.current || Date.now() - armedAt.current > ARMED_MS) return;
    armedAt.current = 0;
    target.current = { since: Date.now(), t0: 0 };
    setPace({ shown: 0 });
  }, [streaming]);

  useEffect(() => {
    const t = setInterval(() => {
      const tg = target.current;
      if (!tg) return;
      const now = Date.now();
      const vs = voiceRef.current;
      const speaking = vs.state === "speaking";
      if (!tg.t0) {
        if (speaking) tg.t0 = now;
        else if (now - tg.since > NO_SOUND_MS) return release();
        return;
      }
      if (!speaking && !streamingRef.current && !busyRef.current) return release();     // he finished, and so has the text
      const speed = vs.cfg?.speed ?? 1;
      setPace({ shown: Math.floor(((now - tg.t0) / 1000) * SPEECH_CPS * speed) });
    }, TICK_MS);
    const release = () => {
      target.current = null;
      setPace(null);
    };
    return () => {
      clearInterval(t);
      release();
    };
  }, []);
}
