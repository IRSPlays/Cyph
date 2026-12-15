/* The Tutor's own page on the phone, opened from Study (docs/mockups/study3/tutor.html). */
import { useState } from "react";
import { studyToday, tutorThread } from "../lib/resources";
import { useResource } from "../lib/store";
import { ChatMenu, Conversation, Threads } from "../study3/Tutor";
import { Bar, I, push, Sheet, swap } from "./kit";
import "katex/dist/katex.min.css";

export function TutorPage({ id }: { id?: string }) {
  const chat = useResource(tutorThread(id ?? "")), subjects = useResource(studyToday()).data?.subjects ?? [];
  const [open, setOpen] = useState(false);
  const to = (t: string | null) => { setOpen(false); swap({ k: "tutor", id: t ?? undefined }); };
  return (
    <>
      <Bar title="Tutor" sub={id ? chat.data?.subject || chat.data?.title || "Your question" : "New question"}>
        <button className="ib" aria-label="Your questions" onClick={() => setOpen(true)}><I k="clock" /></button>
      </Bar>
      <div className="tt-page">
        <Conversation key={id ?? "new"} id={id ?? null} device="phone" onOpenNote={(n) => push({ k: "tool", tool: "notes", note: n })} onNew={() => to(null)} onSent={to} />
      </div>
      <Sheet open={open} onClose={() => setOpen(false)} title="Your questions">
        {id && <><div className="plbl" style={{ marginTop: 0 }}>This one</div><ChatMenu key={id} id={id} subjects={subjects} onGone={() => to(null)} /></>}
        <button className="pbtn go wide" style={{ margin: "14px 0" }} onClick={() => to(null)}>New question</button>
        <Threads subjects={subjects} cur={id} onOpen={to} />
      </Sheet>
    </>
  );
}
