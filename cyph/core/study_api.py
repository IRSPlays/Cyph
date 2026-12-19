"""The /study routes. Every one needs a device token (the `auth` dependency of the main app). Uploads are base64 in
JSON, like pictures in chat, so no multipart parser is needed."""
from __future__ import annotations

import base64
import binascii
from typing import Any, Optional

from fastapi import Depends, HTTPException, Response
from pydantic import BaseModel, Field

from .study import RATINGS, StudyError


class PictureDecision(BaseModel):
    action: str


class ChapterIn(BaseModel):
    body: str = Field(max_length=200000)


class SubjectIn(BaseModel):
    name: str
    color: str = "#d9984a"


class SourceIn(BaseModel):
    subject: str
    title: str = ""
    mime: str
    data: str = ""            # base64
    text: str = ""


class NoteIn(BaseModel):
    subject: Optional[str] = None
    title: str = ""
    body: str = ""
    topic: Optional[str] = None


class NotePatch(BaseModel):
    title: Optional[str] = None
    body: Optional[str] = None
    topic: Optional[str] = None


class CardIn(BaseModel):
    subject: str
    front: str
    back: str
    topic: Optional[str] = None
    state: str = "approved"
    image_id: Optional[str] = None


class CardPatch(BaseModel):
    front: Optional[str] = None
    back: Optional[str] = None
    topic: Optional[str] = None
    state: Optional[str] = None
    image_id: Optional[str] = None


class DraftIn(BaseModel):
    subject: Optional[str] = None
    note_id: Optional[str] = None
    text: str = ""
    n: Optional[int] = None


class TriageIn(BaseModel):
    action: str
    front: Optional[str] = None
    back: Optional[str] = None
    topic: Optional[str] = None
    image_id: Optional[str] = None


class CardImageIn(BaseModel):
    mime: Optional[str] = None
    data: Optional[str] = None
    source_id: Optional[str] = None
    page: int = 1
    box: Optional[list[float]] = None


class ApproveAllIn(BaseModel):
    subject: Optional[str] = None
    source_id: Optional[str] = None


class ReviewIn(BaseModel):
    rating: Optional[int] = None      # 1 Again, 2 Hard, 3 Good, 4 Easy
    grade: Optional[int] = None       # legacy 0/1/2, read as rating grade + 1


class SettleIn(BaseModel):
    simpler: bool = False             # True: use Cyph's simpler card; False: keep the card as it is


class CyphIn(BaseModel):
    message: str = ""
    subject: Optional[str] = None
    question: str = ""
    topic: str = ""
    history: list[dict] = []
    want: str = "auto"


class MethodIn(BaseModel):
    question_id: Optional[str] = None
    question: str = ""
    subject: Optional[str] = None
    topic: str = ""
    attempt: str = ""
    session: Optional[str] = None
    card_id: Optional[str] = None


class MethodFlagIn(BaseModel):
    question_id: Optional[str] = None
    question: str = ""
    recipe: str = ""
    lesson: Any = None
    reason: str = ""


class LessonCardsIn(BaseModel):
    subject: Optional[str] = None
    topic: str = ""
    cards: list[dict] = []


class TutorIn(BaseModel):
    question: str = ""
    subject: Optional[str] = None
    step: int = 0
    history: str = ""
    images: list[dict] = []


class PracticeIn(BaseModel):
    subject: str
    topic: Optional[str] = None
    kind: str = "structured"


class AnswerIn(BaseModel):
    answer: str = ""
    images: list[dict] = []


class PaperIn(BaseModel):
    subject: str
    question: str
    answer: str = ""
    scheme: str = ""
    marks: int = 4
    topic: Optional[str] = None
    images: list[dict] = []


class TestIn(BaseModel):
    subject: str
    title: str
    date: str
    topics: list[str] = []
    blocks: list[int] = [7, 3, 1]
    time: str = "16:00"
    minutes: int = 45


class TopicPatch(BaseModel):
    name: Optional[str] = None
    merge_into: Optional[str] = None


class TitleIn(BaseModel):
    subject: Optional[str] = None
    title: str = ""
    topic: Optional[str] = None


class ShelfEditIn(BaseModel):
    subject: Optional[str] = None
    title: Optional[str] = None
    topic: Optional[str] = None


class ConfirmIn(BaseModel):
    n: int
    text: str


class CheckTopicIn(BaseModel):
    topic_id: str


class BlurtIn(BaseModel):
    topic_id: str


class PageIn(BaseModel):
    strokes: list[dict]
    background: Optional[str] = None


class BgIn(BaseModel):
    background: str = "lined"


class ItemIn(BaseModel):
    id: Optional[str] = None
    kind: str
    x: float = 0
    y: float = 0
    w: float = 0
    h: float = 0
    data: dict[str, Any] = {}


class InboxIn(BaseModel):
    title: str = ""
    mime: str
    data: str = ""
    text: str = ""
    subject: Optional[str] = None
    topic: Optional[str] = None


class FileIn(BaseModel):
    subject: str
    topic: Optional[str] = None
    flow: bool = False
    mode: Optional[str] = None


class InkCardIn(BaseModel):
    box: list[float] = Field(min_length=4, max_length=4)


class StartIn(BaseModel):
    device: str = "desk"
    kind: str = ""            # "", mini, more or topic
    topic: Optional[str] = None
    minutes: Optional[int] = None
    pattern: Optional[str] = None   # kind "drill": the mistake pattern to drill


class LineConfirmIn(BaseModel):     # did Cyph read the flagged line of his picture right?
    ok: bool
    text: str = ""


class LineFixIn(BaseModel):         # "Fix line N"
    text: str


class MistakeLessonIn(BaseModel):
    fresh: bool = False


class RootAnswerIn(BaseModel):
    text: str = ""
    skip: bool = False


class GoalIn(BaseModel):
    target: int


class StepIn(BaseModel):
    grade: Optional[int] = None
    rating: Optional[int] = None                         # v3 card grade, FSRS 1-4; without this field pydantic drops it and every card is Again
    option: Optional[int] = None
    value: Optional[str] = None
    answer: str = ""
    had: Optional[bool] = None
    ticks: list[bool] = []
    images: list[dict] = []
    work: Optional[int] = None                           # which picture is his written working, kept with the attempt


class HintIn(BaseModel):
    n: Optional[int] = None


class FlagIn(BaseModel):
    reason: str = "confusing"


class DebriefIn(BaseModel):
    text: str = ""
    finish: bool = False


class HomeworkIn(BaseModel):
    subject: str
    title: str
    due: str
    topic: Optional[str] = None


class DoneIn(BaseModel):
    done: bool = True


class MoveIn(BaseModel):
    subject: str


class SyllabusIn(BaseModel):
    subject: str
    topics: list[str]
    level: str = "upper"


class UnfiledIn(BaseModel):
    subject: str
    name: str
    topic: str


class MapIn(BaseModel):
    to: str


class LevelIn(BaseModel):
    level: str


class TopicIn(BaseModel):
    subject: str
    name: str
    level: str = "upper"


def pics(raw: list[dict]) -> list[dict]:
    out = []
    for it in raw[:4]:
        try:
            data = base64.b64decode(str(it.get("data", "")), validate=True)
        except (binascii.Error, ValueError):
            raise StudyError("that picture could not be read")
        if str(it.get("mime", "")).lower() not in ("image/png", "image/jpeg", "image/webp") or not data or len(data) > 8 * 1024 * 1024:
            raise StudyError("PNG, JPEG or WebP pictures up to 8 MB")
        out.append({"mime": it["mime"].lower(), "data": data})
    return out


def add_study_routes(app, d, auth, changed):
    def svc():
        if d.study is None:
            raise HTTPException(503, "study is not available on this server")
        return d.study

    def guard(fn):
        try:
            return fn()
        except StudyError as e:
            raise HTTPException(e.code, str(e))

    def sid(ref):                                       # a subject id or name -> id, or None
        s = svc().store.subject(ref)
        return s["id"] if s else None

    # ---- front page, subjects --------------------------------------------------------------
    @app.get("/study/today")
    def study_today(dev: dict = Depends(auth)):
        return guard(lambda: svc().today())

    @app.get("/study/subjects")
    def subjects_get(dev: dict = Depends(auth)):
        return {"subjects": svc().store.subjects()}

    @app.post("/study/subjects")
    def subjects_add(body: SubjectIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.add_subject(body.name, body.color))
        changed("study")
        return got

    @app.delete("/study/subjects/{ref}")
    def subjects_del(ref: str, dev: dict = Depends(auth)):
        guard(lambda: svc().store.remove_subject(svc().store.subject(ref)["id"]))
        changed("study")
        return {"ok": True}

    # ---- sources (imports) ----------------------------------------------------------------------
    @app.post("/study/sources")
    def source_add(body: SourceIn, dev: dict = Depends(auth)):
        try:
            data = base64.b64decode(body.data, validate=True) if body.data else None
        except (binascii.Error, ValueError):
            raise HTTPException(422, "that file could not be read")
        got = guard(lambda: svc().import_source(body.subject, body.title, body.mime, data, body.text))
        changed("study")
        return got

    @app.get("/study/sources")
    def sources_get(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"sources": svc().store.sources(guard(lambda: sid(subject)))}

    @app.get("/study/sources/{rid}")
    def source_get(rid: str, dev: dict = Depends(auth)):
        return guard(lambda: {**svc().store.source(rid), "outputs": svc().store.outputs(rid)})

    @app.get("/study/sources/{rid}/original")
    def source_original(rid: str, dev: dict = Depends(auth)):
        src = guard(lambda: svc().store.source(rid))
        got = svc().store.get_file(src["file_id"])
        if not got:
            raise HTTPException(404, "the original is gone")
        return Response(got[1], media_type=got[0]["mime"], headers={"Cache-Control": "private, max-age=3600"})

    @app.get("/study/sources/{rid}/page/{page}")
    def source_page_png(rid: str, page: int, dev: dict = Depends(auth)):
        from .flow_import import source_page_image
        png = guard(lambda: source_page_image(svc().store, rid, page))
        return as_json("image/png", png)

    @app.post("/study/sources/{rid}/retry")
    def source_retry(rid: str, dev: dict = Depends(auth)):
        return guard(lambda: svc().retry(rid))

    @app.delete("/study/sources/{rid}")
    def source_del(rid: str, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.remove_source(rid))
        changed("study")
        return {"ok": True, **(got or {})}

    def as_json(mime: str, data: bytes):
        return {"mime": mime, "data": base64.b64encode(data).decode()}

    @app.get("/study/files/{fid}/data")
    def file_data(fid: str, dev: dict = Depends(auth)):
        """The same bytes as JSON, for the desktop app whose bridge carries JSON only."""
        got = svc().store.get_file(fid)
        if not got:
            raise HTTPException(404, "no such file")
        return as_json(got[0]["mime"], got[1])

    @app.get("/study/notebooks/{nid}/pdf/data")
    def nb_pdf_data(nid: str, dev: dict = Depends(auth)):
        return as_json("application/pdf", guard(lambda: svc().notebook_pdf(nid)))

    @app.get("/study/files/{fid}")
    def file_get(fid: str, dev: dict = Depends(auth)):
        got = svc().store.get_file(fid)
        if not got:
            raise HTTPException(404, "no such file")
        return Response(got[1], media_type=got[0]["mime"], headers={"Cache-Control": "private, max-age=3600"})

    # ---- notes and search -------------------------------------------------------------------------
    @app.get("/study/notes")
    def notes_get(subject: Optional[str] = None, q: str = "", dev: dict = Depends(auth)):
        return {"notes": svc().store.notes(guard(lambda: sid(subject)), q)}

    @app.post("/study/notes")
    def notes_add(body: NoteIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().save_note(body.subject, body.title, body.body, "typed", body.topic))

    @app.get("/study/notes/{nid}")
    def note_get(nid: str, dev: dict = Depends(auth)):
        return guard(lambda: svc().store.note(nid))

    @app.patch("/study/notes/{nid}")
    def note_patch(nid: str, body: NotePatch, dev: dict = Depends(auth)):
        return guard(lambda: svc().update_note(nid, body.model_dump(exclude_unset=True)))

    @app.delete("/study/notes/{nid}")
    def note_del(nid: str, dev: dict = Depends(auth)):
        guard(lambda: svc().store.remove_note(nid))
        changed("study")
        return {"ok": True}

    @app.get("/study/search")
    def search(q: str, subject: Optional[str] = None, k: int = 5, dev: dict = Depends(auth)):
        return {"results": guard(lambda: svc().search(q, subject, k))}

    @app.post("/study/reindex")
    def reindex(dev: dict = Depends(auth)):
        return {"embedded": guard(lambda: svc().reindex())}

    # ---- topics -----------------------------------------------------------------------------------
    @app.get("/study/topics")
    def topics_get(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"topics": svc().store.topics(guard(lambda: sid(subject))), "weak": svc().store.weak_topics(guard(lambda: sid(subject)))}

    @app.patch("/study/topics/{tid}")
    def topic_patch(tid: str, body: TopicPatch, dev: dict = Depends(auth)):
        def go():
            if body.merge_into:
                svc().store.merge_topics(tid, body.merge_into)
                return {"ok": True}
            return svc().store.rename_topic(tid, body.name or "")
        got = guard(go)
        changed("study")
        return got

    # ---- cards ------------------------------------------------------------------------------------------
    @app.get("/study/cards")
    def cards_get(subject: Optional[str] = None, state: Optional[str] = None, dev: dict = Depends(auth)):
        return {"cards": svc().store.cards(guard(lambda: sid(subject)), state)}

    @app.post("/study/cards")
    def cards_add(body: CardIn, dev: dict = Depends(auth)):
        subject_id = guard(lambda: sid(body.subject))
        if not subject_id:
            raise HTTPException(422, "pick a subject first")
        got = guard(lambda: svc().store.add_card(subject_id, body.front, body.back, body.state, body.topic, image_id=body.image_id))
        changed("study")
        return got

    @app.post("/study/cards/draft")
    def cards_draft(body: DraftIn, dev: dict = Depends(auth)):
        return {"cards": guard(lambda: svc().draft_cards(body.subject, body.note_id, body.text, body.n))}

    @app.post("/study/cards/approve-all")
    def cards_approve_all(body: ApproveAllIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.approve_all(sid(body.subject), body.source_id))
        changed("study")
        return got

    @app.patch("/study/cards/{cid}")
    def card_patch(cid: str, body: CardPatch, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.edit_card(cid, body.model_dump(exclude_unset=True)))
        changed("study")
        return got

    @app.get("/study/drafts")
    def drafts(subject: Optional[str] = None, dev: dict = Depends(auth)):
        rows = guard(lambda: svc().store.drafts(sid(subject)))
        return {"cards": rows, "count": len(rows)}

    @app.post("/study/cards/{cid}/triage")
    def card_triage(cid: str, body: TriageIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.triage(cid, body.action, body.model_dump(exclude={"action"}, exclude_unset=True)))
        changed("study")
        return got if got is not None else {"ok": True, "binned": cid}

    @app.post("/study/cards/{cid}/image")
    def card_image(cid: str, body: CardImageIn, dev: dict = Depends(auth)):
        st = svc().store
        guard(lambda: st.card(cid))
        if body.source_id and body.box:
            from .flow_import import crop_box, source_page_image
            png = guard(lambda: crop_box(source_page_image(st, body.source_id, body.page), body.box))
            fid = st.put_file(f"{cid}.png", "image/png", png)
        elif body.mime and body.data:
            if not body.mime.startswith("image/"):
                raise HTTPException(422, "picture (PNG/JPEG/WebP) only")
            try:
                raw = base64.b64decode(body.data, validate=True)
            except Exception:
                raise HTTPException(422, "bad base64 image")
            fid = st.put_file(f"{cid}", body.mime, raw)
        else:
            raise HTTPException(422, "provide an uploaded image or source_id + box")
        got = guard(lambda: st.set_card_image(cid, fid))
        changed("study")
        return got

    @app.post("/study/cards/{cid}/approve")
    def card_approve(cid: str, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.edit_card(cid, {"state": "approved"}))
        changed("study")
        return got

    @app.post("/study/cards/{cid}/review")
    def card_review(cid: str, body: ReviewIn, dev: dict = Depends(auth)):
        if body.rating is not None:
            rating = body.rating
        elif body.grade in (0, 1, 2):
            rating = body.grade + 1
        else:
            raise HTTPException(422, "rating must be 1 to 4 (or a legacy grade 0, 1 or 2)")
        if rating not in RATINGS:
            raise HTTPException(422, "rating must be 1 to 4")
        got = guard(lambda: svc().store.review(cid, rating))
        changed("study")
        return got

    @app.delete("/study/cards/{cid}")
    def card_del(cid: str, dev: dict = Depends(auth)):
        guard(lambda: svc().store.remove_card(cid))
        changed("study")
        return {"ok": True}

    @app.get("/study/due")
    def due(subject: Optional[str] = None, limit: int = 30, dev: dict = Depends(auth)):
        st = svc().store
        cards = st.daily.cards(guard(lambda: sid(subject)))[:max(1, min(limit, 200))]         # what is left of today's one list
        return {"cards": [{**c, "next": st.preview(c)} for c in cards]}

    @app.get("/study/stats")
    def stats(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return guard(lambda: svc().store.stats(sid(subject)))

    # ---- tutor, practice, papers ----------------------------------------------------------------------
    @app.post("/study/tutor")
    def tutor(body: TutorIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().tutor(body.question, body.subject, body.step, body.history, pics(body.images)))

    @app.post("/study/cyph")
    def cyph(body: CyphIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().cyph(body.message, sid(body.subject), body.question, body.topic, body.history, body.want))

    @app.post("/study/method")
    def method(body: MethodIn, dev: dict = Depends(auth)):
        def go():
            out = svc().method(body.question_id, body.question, body.subject, body.topic, body.attempt, card_id=body.card_id)
            if body.session and (body.question_id or body.card_id):
                eng().shown_method(body.session, body.question_id, card_id=body.card_id)
            return out
        return guard(go)

    @app.post("/study/method/flag")
    def method_flag(body: MethodFlagIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().method_flag(body.question_id, body.question, body.recipe, body.lesson, body.reason))

    @app.post("/study/cyph/cards")
    def cyph_cards(body: LessonCardsIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().save_lesson(sid(body.subject), body.topic, body.cards))

    @app.post("/study/practice")
    def practice(body: PracticeIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().practice(body.subject, body.topic, body.kind))

    @app.post("/study/practice/{pid}/answer")
    def practice_answer(pid: str, body: AnswerIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().mark(pid, body.answer, pics(body.images)))

    @app.post("/study/papers/mark")
    def paper_mark(body: PaperIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().mark_paper(body.subject, body.question, body.answer, body.scheme, body.marks, body.topic, pics(body.images)))

    @app.get("/study/attempts")
    def attempts(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"attempts": svc().store.attempts(guard(lambda: sid(subject)))}

    # ---- tests ------------------------------------------------------------------------------------------
    @app.get("/study/tests")
    def tests_get(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"tests": svc().store.tests(guard(lambda: sid(subject)))}

    @app.post("/study/tests")
    def tests_add(body: TestIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().plan_test(body.subject, body.title, body.date, body.topics, body.blocks, body.time, body.minutes))

    @app.delete("/study/tests/{tid}")
    def tests_del(tid: str, dev: dict = Depends(auth)):
        guard(lambda: svc().remove_test(tid))
        return {"ok": True}

    # ---- notebooks ----------------------------------------------------------------------------------------
    @app.get("/study/notebooks")
    def nb_list(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"notebooks": svc().store.notebooks(guard(lambda: sid(subject)))}

    @app.post("/study/notebooks")
    def nb_add(body: TitleIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.add_notebook(sid(body.subject), body.title, body.topic or ""))
        changed("study")
        return got

    @app.get("/study/notebooks/{nid}")
    def nb_get(nid: str, dev: dict = Depends(auth)):
        return guard(lambda: svc().store.notebook(nid))

    @app.patch("/study/notebooks/{nid}")
    def nb_edit(nid: str, body: ShelfEditIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.edit_notebook(nid, sid(body.subject) if body.subject else None, body.title, body.topic))
        changed("study")
        return got

    @app.delete("/study/notebooks/{nid}")
    def nb_del(nid: str, dev: dict = Depends(auth)):
        guard(lambda: svc().store.remove_notebook(nid))
        changed("study")
        return {"ok": True}

    @app.post("/study/notebooks/{nid}/pages")
    def page_add(nid: str, body: BgIn, dev: dict = Depends(auth)):
        pid = guard(lambda: svc().store.add_page(nid, body.background))
        changed("study")
        return guard(lambda: svc().store.page(pid))

    @app.get("/study/notebooks/{nid}/pdf")
    def nb_pdf(nid: str, dev: dict = Depends(auth)):
        return Response(guard(lambda: svc().notebook_pdf(nid)), media_type="application/pdf")

    # ---- notes check and blurts -------------------------------------------------------------------------
    @app.get("/study/checks")
    def checks_list(days: int = 7, dev: dict = Depends(auth)):
        return guard(lambda: svc().checks.pages(max(0, min(60, days))))

    @app.get("/study/checks/{pid}")
    def check_get(pid: str, dev: dict = Depends(auth)):
        return guard(lambda: svc().checks.view(pid))

    @app.post("/study/pages/{pid}/check")
    def check_run(pid: str, dev: dict = Depends(auth)):
        return guard(lambda: svc().checks.queue(pid))

    @app.post("/study/checks/{pid}/confirm")
    def check_confirm(pid: str, body: ConfirmIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().checks.confirm(pid, body.n, body.text))
        changed("study")
        return got

    @app.patch("/study/checks/{pid}")
    def check_topic(pid: str, body: CheckTopicIn, dev: dict = Depends(auth)):
        return guard(lambda: svc().checks.set_topic(pid, body.topic_id))

    @app.post("/study/blurts")
    def blurt_add(body: BlurtIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().checks.blurt_page(body.topic_id))
        changed("study")
        return got

    @app.get("/study/pages/{pid}")
    def page_get(pid: str, dev: dict = Depends(auth)):
        return guard(lambda: svc().store.page(pid))

    @app.put("/study/pages/{pid}")
    def page_put(pid: str, body: PageIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.save_page(pid, body.strokes, body.background))
        changed("study")
        return got

    @app.delete("/study/pages/{pid}")
    def page_del(pid: str, dev: dict = Depends(auth)):
        guard(lambda: svc().store.remove_page(pid))
        changed("study")
        return {"ok": True}

    @app.post("/study/pages/{pid}/card")
    def page_card(pid: str, body: InkCardIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().inkcards.propose(pid, body.box))
        changed("study")
        return got

    # ---- boards ---------------------------------------------------------------------------------------------
    @app.get("/study/boards")
    def boards_list(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"boards": svc().store.boards(guard(lambda: sid(subject)))}

    @app.post("/study/boards")
    def board_add(body: TitleIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.add_board(sid(body.subject), body.title, body.topic or ""))
        changed("study")
        return got

    @app.patch("/study/boards/{bid}")
    def board_edit(bid: str, body: ShelfEditIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.edit_board(bid, sid(body.subject) if body.subject else None, body.title, body.topic))
        changed("study")
        return got

    @app.get("/study/boards/{bid}")
    def board_get(bid: str, dev: dict = Depends(auth)):
        return guard(lambda: svc().store.board(bid))

    @app.put("/study/boards/{bid}/items")
    def board_put(bid: str, body: ItemIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.put_item(bid, body.model_dump()))
        changed("study")
        return got

    @app.delete("/study/boards/{bid}/items/{iid}")
    def board_item_del(bid: str, iid: str, dev: dict = Depends(auth)):
        guard(lambda: svc().store.remove_item(bid, iid))
        changed("study")
        return {"ok": True}

    @app.delete("/study/boards/{bid}")
    def board_del(bid: str, dev: dict = Depends(auth)):
        guard(lambda: svc().store.remove_board(bid))
        changed("study")
        return {"ok": True}

    # ---- the session engine: one START button -----------------------------------------------------------
    def eng():
        return svc().engine

    @app.get("/study/now")
    def now(device: str = "desk", minutes: Optional[int] = None, dev: dict = Depends(auth)):
        return guard(lambda: eng().now(device, minutes))

    @app.get("/study/nudges")
    def nudges(days: int = 2, dev: dict = Depends(auth)):
        return {"nudges": guard(lambda: eng().nudges(None, max(1, min(7, days))))}

    @app.post("/study/goal")
    def goal_set(body: GoalIn, dev: dict = Depends(auth)):
        return guard(lambda: eng().set_goal(body.target))

    @app.post("/study/session")
    def session_start(body: StartIn, dev: dict = Depends(auth)):
        return guard(lambda: eng().start(body.device, body.kind, body.topic, body.minutes, pattern_id=body.pattern))

    # ---- question dissection and the mistake notebook ---------------------------------------
    def mistake(mid):
        if not svc().store.one("SELECT 1 FROM mistakes WHERE id=?", (mid,)):
            raise HTTPException(404, "no such mistake")

    @app.get("/study/mistakes")
    def mistakes_list(subject: Optional[str] = None, dev: dict = Depends(auth)):
        s = sid(subject) if subject else None
        if subject and not s:
            return {"patterns": []}
        return guard(lambda: {"patterns": eng().mistakes.patterns(s)})

    @app.post("/study/mistakes/{mid}/confirm")
    def mistake_confirm(mid: str, body: LineConfirmIn, dev: dict = Depends(auth)):
        mistake(mid)
        out = guard(lambda: eng().dissect.confirm(mid, body.ok, body.text))
        changed("study")
        return out

    @app.post("/study/mistakes/{mid}/fix")
    def mistake_fix(mid: str, body: LineFixIn, dev: dict = Depends(auth)):
        mistake(mid)
        out = guard(lambda: eng().dissect.fix(mid, body.text))
        changed("study")
        return out

    @app.post("/study/mistakes/{mid}/lesson")
    def mistake_lesson(mid: str, body: MistakeLessonIn, dev: dict = Depends(auth)):
        mistake(mid)
        return guard(lambda: eng().mistakes.lesson(mid, body.fresh))   # a cached lesson shows on no other screen: no broadcast

    @app.get("/study/mistakes/{mid}/root")
    def mistake_root_get(mid: str, dev: dict = Depends(auth)):
        mistake(mid)
        return guard(lambda: {"root": eng().skills.view(mid)})

    @app.post("/study/mistakes/{mid}/root")
    def mistake_root_post(mid: str, body: RootAnswerIn, dev: dict = Depends(auth)):
        mistake(mid)
        out = guard(lambda: eng().skills.skip(mid) if body.skip else eng().skills.answer(mid, body.text))
        changed("study")
        return out

    @app.get("/study/session/{zid}")
    def session_get(zid: str, dev: dict = Depends(auth)):
        return guard(lambda: eng().view(zid))

    @app.post("/study/session/{zid}/answer")
    def session_answer(zid: str, body: StepIn, dev: dict = Depends(auth)):
        return guard(lambda: eng().answer(zid, body.model_dump(exclude={"images"}), pics(body.images)))

    @app.post("/study/session/{zid}/next")
    def session_next(zid: str, dev: dict = Depends(auth)):
        return guard(lambda: eng().next(zid))

    @app.post("/study/session/{zid}/end")
    def session_end(zid: str, dev: dict = Depends(auth)):
        return guard(lambda: eng().end(zid))

    @app.post("/study/session/{zid}/hint")
    def session_hint(zid: str, body: HintIn, dev: dict = Depends(auth)):
        return guard(lambda: eng().hint(zid, body.n))

    @app.post("/study/attempts/{aid}/dispute")
    def attempt_dispute(aid: str, dev: dict = Depends(auth)):
        return guard(lambda: eng().dispute(aid))

    @app.post("/study/questions/{qid}/flag")
    def question_flag(qid: str, body: FlagIn, dev: dict = Depends(auth)):
        return guard(lambda: eng().flag_question(qid, body.reason))

    @app.post("/study/cards/{cid}/flag")
    def card_flag(cid: str, dev: dict = Depends(auth)):
        return guard(lambda: eng().flag_card(cid))

    @app.post("/study/debrief")
    def debrief(body: DebriefIn, dev: dict = Depends(auth)):
        return guard(lambda: eng().debrief(body.text, body.finish))

    @app.get("/study/inbox")
    def inbox(dev: dict = Depends(auth)):
        return {"items": guard(lambda: eng().inbox())}

    @app.post("/study/inbox")
    def inbox_add(body: InboxIn, dev: dict = Depends(auth)):
        try:
            data = base64.b64decode(body.data, validate=True) if body.data else None
        except (binascii.Error, ValueError):
            raise HTTPException(422, "that file could not be read")
        got = guard(lambda: svc().import_source(body.subject, body.title, body.mime, data, body.text, body.topic))
        changed("study")
        return got

    @app.get("/study/inbox/current")
    def inbox_current(dev: dict = Depends(auth)):
        return guard(lambda: svc().inbox_view())

    @app.post("/study/inbox/file-all")
    def inbox_file_all(body: FileIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().file_waiting(body.subject, body.topic))
        changed("study")
        return got

    @app.post("/study/inbox/done-all")
    def inbox_done_all(dev: dict = Depends(auth)):
        got = guard(lambda: svc().finish_read())
        changed("study")
        return got

    @app.post("/study/sources/{rid}/file")
    def source_file(rid: str, body: FileIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().file_source(rid, body.subject, body.topic, flow=body.flow, mode=body.mode))
        changed("study")
        return got

    @app.post("/study/sources/{rid}/done")
    def source_done(rid: str, dev: dict = Depends(auth)):
        got = guard(lambda: svc().finish_source(rid))
        changed("study")
        return got

    @app.post("/study/sources/{rid}/move")
    def source_move(rid: str, body: MoveIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.move_source(rid, svc().store.subject(body.subject)["id"]))
        changed("study")
        return got

    @app.get("/study/library")
    def library(dev: dict = Depends(auth)):
        return guard(lambda: eng().library())

    @app.get("/study/topics/{tid}")
    def topic_get(tid: str, dev: dict = Depends(auth)):
        return guard(lambda: eng().topic_detail(tid))

    @app.post("/study/homework")
    def homework_add(body: HomeworkIn, dev: dict = Depends(auth)):
        return guard(lambda: eng().add_homework(body.subject, body.title, body.due, body.topic))

    @app.post("/study/homework/{hid}")
    def homework_done(hid: str, body: DoneIn, dev: dict = Depends(auth)):
        guard(lambda: eng().done_homework(hid, body.done))
        return {"ok": True}

    @app.post("/study/syllabus")
    def syllabus(body: SyllabusIn, dev: dict = Depends(auth)):
        return {"added": guard(lambda: eng().add_syllabus(body.subject, body.topics, body.level))}

    # ---- the syllabus list: Unfiled, suggestions for old topics, levels, his own topics ----------------
    @app.get("/study/syllabus/unfiled")
    def syllabus_unfiled(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"unfiled": svc().store.unfiled(guard(lambda: sid(subject)))}

    @app.post("/study/syllabus/unfiled")
    def syllabus_file(body: UnfiledIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.file_unfiled(svc().store.subject(body.subject)["id"], body.name, body.topic))
        changed("study")
        return {"moved": got}

    @app.get("/study/syllabus/matches")
    def syllabus_matches(dev: dict = Depends(auth)):
        return {"matches": svc().store.topic_matches()}

    @app.post("/study/topics/{tid}/map")
    def topic_map(tid: str, body: MapIn, dev: dict = Depends(auth)):
        def go():
            dst = svc().store.one("SELECT * FROM topics WHERE id=?", (body.to,))
            if not dst or not svc().store.is_syllabus(dst["code"]):
                raise StudyError("map it onto a syllabus topic")
            svc().store.merge_topics(tid, body.to)
            return dst
        got = guard(go)
        changed("study")
        return got

    @app.post("/study/topics/{tid}/level")
    def topic_level(tid: str, body: LevelIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().store.set_level(tid, body.level))
        changed("study")
        return got

    @app.post("/study/topics")
    def topic_add(body: TopicIn, dev: dict = Depends(auth)):
        def go():
            st = svc().store
            if body.level not in ("lower", "upper"):
                raise StudyError("level is lower or upper")
            if not st._clean_topic(body.name):
                raise StudyError("a topic needs a name")
            tid = st.topic(st.subject(body.subject)["id"], body.name, create=True)
            t = st.one("SELECT * FROM topics WHERE id=?", (tid,))
            return st.set_level(tid, body.level) if str(t["code"] or "").startswith("u.") else t
        got = guard(go)
        changed("study")
        return got

    from .board_api import mount_board_routes
    mount_board_routes(app, svc, auth, guard, changed)

    from .tutor_api import mount_tutor_routes
    mount_tutor_routes(app, svc, auth, guard, pics)

    from .exam_api import mount_exam_routes
    mount_exam_routes(app, svc, auth, guard, sid)

    from .listen_api import mount_listen_routes
    mount_listen_routes(app, svc, auth, guard, sid)

    @app.get("/study/backup")
    def backup_status(dev: dict = Depends(auth)):
        return guard(lambda: svc().backup.status())

    # ---- picture cards: a pass over every imported PDF for cards that need a diagram ----------------------
    @app.post("/study/cards/pictures")
    def pictures_start(dev: dict = Depends(auth)):
        return guard(lambda: svc().pictures.start())

    @app.get("/study/cards/pictures")
    def pictures_status(dev: dict = Depends(auth)):
        return guard(lambda: svc().pictures.status())

    # ---- picture check: each picture card's picture cut again to just the drawing; nothing changes until he taps -----
    @app.get("/study/picture-check")
    def picture_check_list(dev: dict = Depends(auth)):
        return guard(lambda: {"fixes": svc().picture_check.pending(), **svc().picture_check.status()})

    @app.post("/study/picture-check/run")
    def picture_check_run(dev: dict = Depends(auth)):
        return guard(lambda: svc().picture_check.start())

    @app.post("/study/picture-check/{pid}")
    def picture_check_decide(pid: str, body: PictureDecision, dev: dict = Depends(auth)):
        return guard(lambda: svc().picture_check.decide(pid, body.action))

    # ---- Cyph's notes: one per chapter, written from his imports; he can edit them -------------------------
    @app.get("/study/chapters")
    def chapters(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"chapters": guard(lambda: svc().chapters.list(subject))}

    @app.get("/study/chapters/{tid}")
    def chapter(tid: str, retry: bool = False, dev: dict = Depends(auth)):
        return guard(lambda: svc().chapters.get(tid, retry))

    @app.put("/study/chapters/{tid}")
    def chapter_edit(tid: str, body: ChapterIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().chapters.edit(tid, body.body))
        changed("study")
        return got

    # ---- cards that keep failing: they stop repeating, Cyph explains and offers a simpler one ------------------
    @app.get("/study/stuck")
    def stuck(dev: dict = Depends(auth)):
        return {"cards": guard(lambda: svc().stuck.list())}

    @app.post("/study/stuck/{cid}/help")
    def stuck_help(cid: str, dev: dict = Depends(auth)):
        return guard(lambda: svc().stuck.help(cid))

    @app.post("/study/stuck/{cid}/settle")
    def stuck_settle(cid: str, body: SettleIn, dev: dict = Depends(auth)):
        got = guard(lambda: svc().stuck.settle(cid, body.simpler))
        changed("study")
        return got

    # ---- cards merged in the night: what merged, and an undo for each ------------------------------------
    @app.get("/study/merges")
    def merges(dev: dict = Depends(auth)):
        return {"merges": guard(lambda: svc().merger.recent())}

    @app.post("/study/merges/run")
    def merges_run(dev: dict = Depends(auth)):
        got = guard(lambda: svc().merger.run())
        changed("study")
        return got

    @app.post("/study/merges/{mid}/undo")
    def merge_undo(mid: str, dev: dict = Depends(auth)):
        got = guard(lambda: svc().merger.undo(mid))
        changed("study")
        return got

    @app.post("/study/backup")
    def backup_now(dev: dict = Depends(auth)):
        return guard(lambda: svc().backup.run_once(force=True))

    from .pen import PenRelay
    from .graphs import plot_svg
    _pen = [None]

    def pen_relay():
        if _pen[0] is None:
            _pen[0] = PenRelay(svc())
        return _pen[0]

    @app.post("/study/pen/recognise")
    def pen_recognise(body: dict, dev: dict = Depends(auth)):
        return guard(lambda: pen_relay().recognise(body.get("strokes") or [], dev.get("name", "iPad")))

    @app.get("/study/pen/recent")
    def pen_recent(dev: dict = Depends(auth)):
        return {"items": pen_relay().recent()}

    @app.post("/study/pen/graph")
    def pen_graph(body: dict, dev: dict = Depends(auth)):
        def go():
            try:
                svg = plot_svg(str(body.get("expr") or ""), float(body.get("x_min", -10)), float(body.get("x_max", 10)), str(body.get("title") or ""))
            except Exception as e:
                raise StudyError(str(e))
            return {"svg": svg}
        return guard(go)
