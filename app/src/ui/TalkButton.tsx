import { TALK_KEY, useTalk } from "../lib/voiceStore";

/** Talk to him. Tap to start, tap again to send; or hold, and let go to send. He hears nothing at any other time: the
 *  microphone on the PC is closed unless this (or holding F8) is on. Escape throws the recording away. `screen` is the
 *  minimized window, where what you say may come with a screenshot. */
export function TalkButton({ short = false, screen = false }: { short?: boolean; screen?: boolean }) {
  const { available, v, rec, press, release } = useTalk(screen);
  const busy = v.state === "thinking";
  const text = !available ? (short ? "● MIC" : "● NO VOICE") : rec ? (short ? "■ SEND" : "■ SEND IT") : busy ? "● …" : short ? "● TALK" : "● TALK";
  return (
    <button
      className={"key mic" + (rec ? " hot" : "")}
      style={{ ["--lvl" as string]: rec ? v.level ?? 0.4 : 0 }}
      disabled={!available}
      aria-pressed={available ? rec : undefined}
      aria-label={rec ? "send what you said" : "talk to Cyph"}
      title={available
        ? rec
          ? "Recording. Tap again (or let go, if you held it) to send. Esc throws it away."
          : `Tap to talk, tap again to send. Or hold it and let go. Or hold ${TALK_KEY}. He hears nothing otherwise.`
        : "Voice is not running. It starts with the app, once the agent is paired (arm_pair.ps1)."}
      onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); void press(); }}
      onPointerUp={release}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) void press(); } }}
    >
      {text}
    </button>
  );
}
