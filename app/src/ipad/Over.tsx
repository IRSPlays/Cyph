/* Cyph himself, sliding over from the right (or docked beside the page when pinned). The real chat: the same transcript,
   the same socket and the same brain as the PC and the phone. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CyphEngine } from "../face/engine";
import { MOODS } from "../face/engine";
import { hasMaths } from "../lib/rich";
import { api } from "../lib/api";
import { useBrain } from "../lib/brain";
import { parseMood } from "../lib/chat";
import { say, useChatState } from "../lib/chatStore";
import { clockOf, dateOf, dayLabel, useClock } from "../lib/clock";
import { useNap, toggleNap } from "../lib/nap";
import { usePaced } from "../lib/pace";
import { MAX_PICS, toPic } from "../lib/pics";
import { liveMute, liveStart, liveStop, useLive } from "../lib/realtime";
import { toast } from "../lib/toast";
import type { Pic } from "../lib/types";
import { useTalk } from "../lib/voiceStore";
import { CyphCanvas } from "../ui/CyphCanvas";
import { useBriefly } from "./brief";
import { closeCyph, errText, Icon, Rich, useOver } from "./kit";

const QUICK = ["Plan tomorrow with me", "How's my week looking?", "What do you notice about me lately?", "Quiz me on physics"];
const MOOD_KEYS = ["happy", "excited", "think", "sleepy", "confused", "sad", "angry", "love"];

/** What the Study page has Cyph say: one line and 2 or 3 replies, shown under the chat while Study is open. The notebook
 *  can say more than one bubble (`lines`, with `bold`/`hot` parts stressed) and a status under his name (`status`). */
export interface StudyLine {
  text: string; mood: string; replies: { label: string; onPick: () => void }[];
  lines?: string[]; bold?: string[]; hot?: string[]; status?: string;
}
// two slots: the Study page's line, and the full-screen notebook's, which wins while the notebook is open
const slots: Record<"page" | "notebook", StudyLine | null> = { page: null, notebook: null };
let studyLine: StudyLine | null = null;
const studySubs = new Set<() => void>();
export function setOverStudy(l: StudyLine | null, slot: "page" | "notebook" = "page") {
  slots[slot] = l;
  studyLine = slots.notebook ?? slots.page;
  studySubs.forEach((f) => f());
}
export const useOverStudy = () => useSyncExternalStore((f) => { studySubs.add(f); return () => void studySubs.delete(f); }, () => studyLine);

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The text with the `hot` parts in coral and the `bold` ones in cream (the text itself is unchanged). */
function stressed(text: string, hot: string[] = [], bold: string[] = []): React.ReactNode {
  const all = [...hot, ...bold].filter(Boolean);
  if (!all.length) return text;
  const parts = text.split(new RegExp(`(${all.sort((a, b) => b.length - a.length).map(esc).join("|")})`, "g"));
  return parts.map((p, i) => (i % 2 === 0 ? p : bold.includes(p) ? <b key={i} className="ip-sb">{p}</b> : <em key={i} className="ip-sh">{p}</em>));
}

export function Over({ pinned, study, onPin }: { pinned: boolean; study?: StudyLine | null; onPin?: (on: boolean) => void }) {
  const ov = useOver();
  const open = pinned || ov.open;
  const chat = useChatState();
  const msgs = usePaced(chat.messages);
  const brain = useBrain();
  const clock = useClock();
  const [engine, setEngine] = useState<CyphEngine | null>(null);
  const napping = useNap(engine);
  const [text, setText] = useState("");
  const [pics, setPics] = useState<Pic[]>([]);
  const [mood, setMood] = useState("rest");
  const feed = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const talk = useTalk();
  const live = useLive();
  const said = useBriefly(study?.text ? `${study.mood}|${study.lines?.join("\n") ?? study.text}|${study.replies.map((r) => r.label).join(",")}` : "");

  useEffect(() => { if (ov.draft) { setText(ov.draft); setTimeout(() => box.current?.focus(), 350); } }, [ov.draft]);
  useEffect(() => { if (ov.pics.length) setPics(ov.pics); }, [ov.pics]);
  useEffect(() => { feed.current?.scrollTo({ top: feed.current.scrollHeight, behavior: "smooth" }); }, [msgs, open, chat.busy, study?.text]);
  useEffect(() => { if (study?.mood) engine?.setMood(study.mood, 8); }, [engine, study?.mood, study?.text]);
  useEffect(() => {
    if (!engine) return;
    engine.onMood = (m) => setMood(m);
    return () => void (engine.onMood = null);
  }, [engine]);
  useEffect(() => { engine?.listen(text.length > 0); }, [engine, text.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {                               // Escape closes him
    if (pinned || !ov.open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && closeCyph();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [pinned, ov.open]);

  const addPics = async (files: Blob[]) => {
    for (const f of files) {
      if (pics.length >= MAX_PICS) return void toast(`At most ${MAX_PICS} pictures at a time.`);
      try { const p = await toPic(f); setPics((l) => (l.length >= MAX_PICS ? l : [...l, p])); } catch (e) { toast((e as Error).message); }
    }
  };
  const send = (t = text) => {
    const fromBox = t === text;
    const withPics = fromBox ? pics : [];
    if (!t.trim() && !withPics.length) return;
    void say(t, withPics).then((ok) => { if (ok && fromBox) { setText(""); setPics([]); } });
  };
  const plan = async (body: string) => {
    try { await api.planAdd({ title: body.replace(/\s+/g, " ").trim().slice(0, 80), date: clock.date, kind: "task" }); toast("Added to today's plan."); } catch (e) { toast(errText(e)); }
  };

  const streaming = chat.messages.some((m) => m.role === "cyph" && m.streaming);
  const thinking = chat.busy && !streaming;
  const lastC = msgs.map((m) => m.role).lastIndexOf("cyph");
  const state = !chat.connected ? "reconnecting…" : thinking ? "thinking" : streaming ? "talking" : talk.rec ? "hearing you" : napping ? "napping" : mood === "rest" ? "here" : mood;
  let lastDay = "";

  return (
    <section className={"ip-over" + (open ? " open" : "")} aria-label="Cyph" aria-hidden={!open}>
      <div className="ip-otop">
        <div className="ip-oface"><CyphCanvas fill={0.9} max={8} onEngine={setEngine} /></div>
        <div style={{ minWidth: 0 }}>
          <h3>Cyph</h3>
          <small>{study?.status ? `${state === "here" ? "rest" : state}, ${study.status}` : `${brain.label} · ${state}`}</small>
        </div>
        <span className="ip-sp" />
        <button className="ip-round" aria-label={napping ? "wake him" : "quiet for an hour"} title={napping ? "Wake him" : "Quiet for an hour"}
          onClick={() => { toggleNap(napping); toast(napping ? "He's awake." : "Quiet for an hour. He'll nap."); }}>{napping ? "☀" : "☾"}</button>
        {onPin && <button className={"ip-round" + (pinned ? " on" : "")} aria-label={pinned ? "unpin Cyph from the page" : "pin Cyph beside the page"} title={pinned ? "Unpin" : "Pin beside the page"} onClick={() => onPin(!pinned)}><Icon k="pin" size={16} /></button>}
        {!pinned && <button className="ip-round" aria-label="close" onClick={closeCyph}><Icon k="x" size={16} /></button>}
      </div>

      <div className="ip-row2 ip-moods" style={{ marginBottom: 10, gap: 4, flexWrap: "nowrap", overflowX: "auto" }}>
        {MOOD_KEYS.filter((k) => MOODS.includes(k)).map((k) => (
          <button key={k} className={"ip-chip sm" + (mood === k ? " on" : "")} onClick={() => engine?.setMood(k, 6)} title={k}>{k}</button>
        ))}
      </div>

      {live.phase !== "off" && (
        <div className="ip-live">
          {live.phase === "loading" ? <span className="ip-spin" /> : <span className="ip-wave">{[0, 1, 2, 3, 4].map((i) => <i key={i} style={{ animationPlayState: live.who === "quiet" || live.muted ? "paused" : "running" }} />)}</span>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <b style={{ fontWeight: 500 }}>{live.phase === "loading" ? "Waking Omni on your PC…" : live.muted ? "Muted" : live.who === "you" ? "Listening to you" : live.who === "him" ? "Cyph is talking" : "Realtime is on"}</b>
            {live.text && <div className="ip-small" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{live.text}</div>}
          </div>
          <button className="ip-chip sm" onClick={() => liveMute(!live.muted)}>{live.muted ? "Unmute" : "Mute"}</button>
          <button className="ip-chip sm co" onClick={liveStop}>End</button>
        </div>
      )}

      <div className="ip-ochat" ref={feed}>
        {msgs.length === 0 && !thinking && (
          <div className="ip-col" style={{ margin: "auto 0" }}>
            <p className="ip-say" style={{ color: "var(--dim)" }}>Say hi. Everything here is the same chat as the PC, the phone and Telegram.</p>
          </div>
        )}
        {msgs.map((m, i) => {
          const day = m.t ? dateOf(m.t) : "";
          const sep = day && day !== lastDay ? (lastDay = day, <div key={"d" + m.id} className="ip-msg ev">{day === clock.date ? "today · " : ""}{dayLabel(day).toLowerCase()}</div>) : null;
          const stamp = m.t ? clockOf(m.t) : "";
          const via = m.src === "tg" ? " · telegram" : m.src && m.src !== "app" ? ` · ${m.src}` : "";
          let row;
          if (m.role === "user") {
            row = (
              <div className="ip-msg me">
                {m.pics?.map((u, k) => <img key={k} src={u} alt="picture you sent" />)}
                {m.imgs ? <div className="ip-small">📷 {m.imgs} picture{m.imgs > 1 ? "s" : ""}</div> : null}
                {m.text}<small>{stamp}{via}</small>
              </div>
            );
          } else if (m.role === "event") {
            row = <div className={"ip-msg ev" + (m.ok === false ? " bad" : "")}>{m.text} · {m.ok === false ? "failed" : "done"}</div>;
          } else if (m.role === "system") {
            row = <div className="ip-msg sys">{m.text}</div>;
          } else {
            const { mood: tag, body } = parseMood(m.text);
            row = (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", maxWidth: "100%" }}>
                <div className="ip-msg c">
                  {hasMaths(body) ? <Rich text={body} inline /> : body}{m.streaming && <span className="ip-caret" />}
                  <small>{tag && tag !== "rest" ? `${tag} · ` : ""}{stamp}{via}</small>
                </div>
                {!m.streaming && i === lastC && body && (
                  <div className="ip-macts">
                    <button onClick={() => void say("❤️ (that last one)")}>♥ react</button>
                    <button onClick={() => void plan(body)}>+ plan</button>
                    <button onClick={() => void say("say that again, shorter")}>↺ again</button>
                  </div>
                )}
              </div>
            );
          }
          return <div key={m.id} style={{ display: "contents" }}>{sep}{row}</div>;
        })}
        {thinking && <div className="ip-msg c ip-think"><i /><i /><i /></div>}
        {study?.text && said && (
          <div className="ip-ostudy" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8, maxWidth: "100%" }}>
            {study.lines?.length
              ? study.lines.map((t, i) => <div key={i} className="ip-msg c">{stressed(t, study.hot, study.bold)}</div>)
              : <div className="ip-msg c"><Rich text={study.text} inline /></div>}
            {study.replies.length > 0 && <div className="ip-row2" style={{ gap: 6 }}>{study.replies.map((r, i) => <button key={r.label} className={"ip-chip sm" + (study.lines && i === 0 ? " on" : "")} onClick={r.onPick}>{r.label}</button>)}</div>}
          </div>
        )}
      </div>

      {!text && !pics.length && msgs.length < 60 && !study?.text && (
        <div className="ip-row2" style={{ marginTop: 10, gap: 6 }}>
          {QUICK.slice(0, 3).map((q) => <button key={q} className="ip-chip sm" onClick={() => send(q)}>{q}</button>)}
        </div>
      )}
      {pics.length > 0 && (
        <div className="ip-thumbs" style={{ marginTop: 10 }}>
          {pics.map((p, i) => <span key={i}><img src={p.url} alt={`picture ${i + 1}`} /><button aria-label="remove" onClick={() => setPics((l) => l.filter((_, j) => j !== i))}>✕</button></span>)}
        </div>
      )}
      <div className="ip-otalk">
        <div className="ip-compose" style={{ flex: 1 }}>
          <textarea ref={box} rows={1} value={text} placeholder={chat.connected ? "Say something to Cyph…" : "Offline. Reconnecting…"}
            onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = e.target.scrollHeight + "px"; }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            onPaste={(e) => {
              const files = [...e.clipboardData.items].filter((it) => it.kind === "file" && it.type.startsWith("image/")).map((it) => it.getAsFile()).filter((f): f is File => !!f);
              if (files.length) { e.preventDefault(); void addPics(files); }
            }} />
          <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => { void addPics([...(e.target.files ?? [])]); e.target.value = ""; }} />
          <button className="ip-round" aria-label="add a picture" onClick={() => file.current?.click()}><Icon k="photo" size={17} /></button>
          {(text.trim() || pics.length > 0) && <button className="ip-round go" aria-label="send" disabled={chat.busy} onClick={() => send()}><Icon k="send" size={17} /></button>}
        </div>
        {!text.trim() && !pics.length && (
          live.phase === "off"
            ? <>
                <button className={"ip-mic" + (talk.rec ? " rec" : "")} disabled={!talk.available} aria-label={talk.rec ? "send what you said" : "talk"}
                  title={talk.available ? "Tap to talk, tap again to send. Or hold." : "Voice runs on your PC, which is not connected"}
                  onPointerDown={() => void talk.press()} onPointerUp={talk.release} onPointerCancel={talk.release}><Icon k="mic" /></button>
                <button className="ip-round" style={{ width: 52, height: 52 }} disabled={!talk.available} aria-label="realtime mode" title="Realtime: talk with no button" onClick={liveStart}><Icon k="live" /></button>
              </>
            : null
        )}
      </div>
    </section>
  );
}
