/** Opens "Show me the method" for one question: asks the server, shows a wait, then the board over the work area. */
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../../../lib/api";
import { toast } from "../../../lib/toast";
import { errText } from "../../kit";
import "./method.css";
import type { MethodReply } from "./model";

const MethodPlayer = lazy(() => import("./MethodPlayer").then((m) => ({ default: m.MethodPlayer })));

export interface MethodQuestion { id?: string; text: string; subject?: string; topic?: string; /** the session it is in: opening the method counts as needing help */ session?: string }

export function useMethod(q: MethodQuestion | null | undefined, onAsk?: (chip: string) => void): { open?: (attempt?: string) => void; node: ReactNode; close: () => void } {
  const [st, setSt] = useState<null | "wait" | MethodReply>(null);
  const ticket = useRef(0);
  const close = () => { ticket.current++; setSt(null); };
  useEffect(() => close, [q?.id, q?.text]);                       // a new question closes the old lesson
  const open = q?.id ? async (attempt = "") => {
    const mine = ++ticket.current;
    setSt("wait");
    try {
      const r = await api.studyMethod({ question_id: q.id, question: q.text, subject: q.subject, topic: q.topic, attempt: attempt.slice(0, 1500), session: q.session });
      if (ticket.current === mine) setSt(r);
    } catch (e) {
      if (ticket.current === mine) { toast(errText(e)); setSt(null); }
    }
  } : undefined;
  const wait = (
    <div className="mth-wait" role="status">
      <div className="ip-col" style={{ alignItems: "center", gap: 12 }}>
        <span className="ip-spin" />
        <span>Cyph is working out the method for this question…</span>
        <button className="ip-chip sm" onClick={close}>Cancel</button>
      </div>
    </div>
  );
  const node = st === "wait" ? wait : st ? (
    <Suspense fallback={wait}>
      <MethodPlayer reply={st} question={q?.text ?? ""} questionId={q?.id} onClose={close} onAsk={(c) => { close(); onAsk?.(c); }} />
    </Suspense>
  ) : null;
  return { open, node, close };
}
