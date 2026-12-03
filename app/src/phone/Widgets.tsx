/* Widgets: all twelve, drawn here the way they look on your home screen, the plan ones from your real plan. Tap one to
   read what it does, see how many you've placed, and add it (Android asks where). The widgets themselves run on the home
   screen, from the snapshot this app sends; they keep counting minutes when the app is closed. */
import { useRef, useState } from "react";
import { parseMood } from "../lib/chat";
import { useChatState } from "../lib/chatStore";
import { useClock } from "../lib/clock";
import { lengthOf } from "../lib/conflicts";
import { fmtMin, toMin } from "../lib/dates";
import { KIND_COLOR, formatLeft } from "../lib/day";
import { native } from "../lib/native";
import { planRange } from "../lib/resources";
import { useResource } from "../lib/store";
import { useSync } from "../lib/sync";
import { CyphCanvas } from "../ui/CyphCanvas";
import { Bar, I, say, Sheet } from "./kit";

interface W { id: string; name: string; size: "s4x2" | "s2x2" | "s2x1"; emoji?: string; what: string }
const LIST: W[] = [
  { id: "Widget4x2", name: "Now & next", size: "s4x2", what: "His face, the block that's on, how long is left, and what comes next. Tap to open the app." },
  { id: "Widget2x2", name: "Now", size: "s2x2", what: "The block that's on and the minutes left. The edge fills as it goes." },
  { id: "WidgetFace", name: "Face", size: "s2x2", what: "Just Cyph, in the mood of his last message." },
  { id: "Widget2x1", name: "Next", size: "s2x1", what: "One line: what's next and when." },
  { id: "WidgetBoop", name: "Boop", size: "s2x1", emoji: "👃", what: "Boop the snoot. The edge fills towards the next 50 boops. Boop fast and he gets silly, then grumpy." },
  { id: "WidgetSnack", name: "Snack", size: "s2x1", emoji: "🍖", what: "Feed him. The edge is the bowl: it drains over eight hours and turns amber, then coral, as he gets hungrier." },
  { id: "WidgetBall", name: "Ask the ball", size: "s2x1", emoji: "🎱", what: "Shake for advice. The answers are a list on the phone, so it works offline." },
  { id: "WidgetCoin", name: "Coin & dice", size: "s2x1", emoji: "🪙", what: "Two halves, coin and dice, and a line from him. Tap a half and it spins and lands." },
  { id: "WidgetNap", name: "Nap timer", size: "s2x1", emoji: "😴", what: "Tap the number to change the minutes, tap START to nap. The edge fills as the nap goes on." },
  { id: "WidgetExcuse", name: "I don't wanna", size: "s2x1", emoji: "🙅", what: "A ridiculous excuse for whatever block is on now." },
  { id: "WidgetBusy", name: "Look busy", size: "s2x1", emoji: "💻", what: "Fake build logs scroll for a few seconds; the edge is the build progress." },
  { id: "WidgetBattery", name: "Battery feelings", size: "s2x1", emoji: "🔋", what: "Your phone's battery as his feelings. No link home needed." },
];

export function Widgets() {
  const clock = useClock();
  const plan = useResource(planRange(clock.date, 1));
  const chat = useChatState();
  const sync = useSync();
  const [pick, setPick] = useState<W | null>(null);
  const [, bump] = useState(0);
  const last = useRef<W | null>(null);
  if (pick) last.current = pick;
  const shown = pick ?? last.current;

  const timed = (plan.data ?? []).filter((e) => e.date === clock.date && e.time && e.status === "planned").sort((a, b) => a.time!.localeCompare(b.time!));
  const endOf = (e: (typeof timed)[number]) => toMin(e.time!) + Math.max(15, lengthOf(e));
  const cur = timed.find((e) => toMin(e.time!) <= clock.minutes && clock.minutes < endOf(e));
  const next = timed.find((e) => toMin(e.time!) > clock.minutes);
  const prog = cur ? (clock.minutes - toMin(cur.time!)) / Math.max(1, endOf(cur) - toMin(cur.time!)) : 0;
  const lastC = [...chat.messages].reverse().find((m) => m.role === "cyph" && !m.streaming);
  const mood = (lastC && parseMood(lastC.text).mood) || "rest";
  const count = (id: string) => native?.widgetCount?.(id) ?? 0;
  const total = LIST.reduce((n, w) => n + count(w.id), 0);

  const add = (w: W) => {
    const ok = native?.pinWidget?.(w.id) ?? false;
    if (ok) say("Android will ask where to put it.");
    else say("Your launcher won't add it from here. Long-press the home screen → Widgets → Cyph.");
    setTimeout(() => bump((n) => n + 1), 4000);
  };

  const body = (w: W) => {
    switch (w.id) {
      case "Widget4x2": return <>
        <div className="face"><CyphCanvas fill={1} max={3} /></div>
        <div style={{ minWidth: 0 }}>
          <div className="wl">{cur ? `Now · ${formatLeft(endOf(cur) - clock.minutes)} left` : "Next"}</div>
          <div className="wt">{cur?.title ?? next?.title ?? "Free"}</div>
          <div className="ws">{cur ? (next ? `then ${next.title} at ${next.time}` : "then you're free") : next ? `at ${next.time} · in ${formatLeft(toMin(next.time!) - clock.minutes)}` : "Nothing else today"}</div>
        </div>
        {sync.connected && <i className="on2" />}
      </>;
      case "Widget2x2": return <><div className="wl">Now</div><div className="wt">{cur?.title ?? "Free"}</div><div className="ws">{cur ? `${formatLeft(endOf(cur) - clock.minutes)} left · until ${fmtMin(endOf(cur))}` : "nothing on"}</div></>;
      case "WidgetFace": return <><div style={{ width: 72, height: 76 }}><CyphCanvas fill={1} max={2} /></div><div className="ws">{mood}</div></>;
      case "Widget2x1": return <><div className="wl">Next</div><div className="ws" style={{ color: "var(--tx)" }}>{next ? `${next.time} ${next.title}` : "nothing else today"}</div></>;
      default: return <><div style={{ fontSize: 22, lineHeight: 1 }}>{w.emoji}</div><div className="ws" style={{ color: "var(--tx)", marginTop: 4 }}>{w.name}</div></>;
    }
  };
  const ring = (w: W) => w.id === "Widget4x2" || w.id === "Widget2x2" ? { ["--p" as string]: cur ? prog : 0, ["--c" as string]: cur ? KIND_COLOR[cur.kind] ?? "var(--ne)" : "var(--ne)" } : { ["--p" as string]: 1, ["--c" as string]: w.emoji ? "var(--am)" : "var(--ne)" };

  return (
    <>
      <Bar title="Widgets" sub={native?.widgetCount ? `${total} on your home screen` : "For your home screen"} />
      <div className="bd">
        <p className="small" style={{ margin: "0 4px 12px" }}>This is how they look with today's plan. Tap one to add it.</p>
        <div className="home">
          <div className="wg">
            {LIST.map((w) => (
              <button key={w.id} className={"w " + w.size} style={ring(w)} aria-label={`${w.name} widget`} onClick={() => setPick(w)}>
                <div>{body(w)}{count(w.id) > 0 && <span className="bdg" style={{ top: 4, left: "auto", right: 6, background: "var(--ne)", color: "#0b1a0d" }}>{count(w.id)}</span>}</div>
              </button>
            ))}
          </div>
        </div>
        {!native && <p className="small" style={{ margin: "12px 4px" }}>Widgets need the Android app.</p>}
      </div>
      <Sheet open={!!pick} onClose={() => setPick(null)} title={shown?.name}>
        {shown && <>
          <p style={{ fontSize: 13.5, lineHeight: 1.5, marginBottom: 10 }}>{shown.what}</p>
          <p className="small" style={{ marginBottom: 14 }}>{shown.size === "s4x2" ? "4 × 2" : shown.size === "s2x2" ? "2 × 2" : "2 × 1"} · {native?.widgetCount ? `${count(shown.id)} placed` : "Android only"}</p>
          <button className="pbtn go wide" disabled={!native} onClick={() => { add(shown); setPick(null); }}><I k="plus" s={16} />Add to home screen</button>
        </>}
      </Sheet>
    </>
  );
}
