"""The Tutor's routes. The photos come as base64 in JSON, like every other upload."""
from __future__ import annotations

from typing import Optional

from fastapi import Depends
from pydantic import BaseModel


class NewIn(BaseModel):
    subject: Optional[str] = None
    text: str = ""
    images: list[dict] = []


class SayIn(BaseModel):
    text: str = ""
    images: list[dict] = []
    want: str = ""                     # "differently": the same step, explained another way


class EditIn(BaseModel):
    title: Optional[str] = None
    subject: Optional[str] = None


def mount_tutor_routes(app, svc, auth, guard, pics):
    def tutor():
        return svc().tutors

    @app.get("/study/tutor/threads")
    def tutor_list(dev: dict = Depends(auth)):
        return {"threads": guard(lambda: tutor().threads())}

    @app.post("/study/tutor/threads")
    def tutor_new(body: NewIn, dev: dict = Depends(auth)):
        return guard(lambda: tutor().start(body.subject, body.text, pics(body.images)))

    @app.get("/study/tutor/threads/{tid}")
    def tutor_get(tid: str, dev: dict = Depends(auth)):
        return guard(lambda: tutor().thread(tid))

    @app.post("/study/tutor/threads/{tid}/say")
    def tutor_say(tid: str, body: SayIn, dev: dict = Depends(auth)):
        return guard(lambda: tutor().say(tid, body.text, pics(body.images), body.want))

    @app.post("/study/tutor/threads/{tid}/solution")
    def tutor_solution(tid: str, dev: dict = Depends(auth)):
        return guard(lambda: tutor().solution(tid))

    @app.post("/study/tutor/threads/{tid}/retry")
    def tutor_retry(tid: str, dev: dict = Depends(auth)):
        return guard(lambda: tutor().retry(tid))

    @app.post("/study/tutor/threads/{tid}/stop")
    def tutor_stop(tid: str, dev: dict = Depends(auth)):
        return guard(lambda: tutor().stop(tid))

    @app.patch("/study/tutor/threads/{tid}")
    def tutor_edit(tid: str, body: EditIn, dev: dict = Depends(auth)):
        return guard(lambda: tutor().edit(tid, body.title, body.subject))

    @app.delete("/study/tutor/threads/{tid}")
    def tutor_delete(tid: str, dev: dict = Depends(auth)):
        guard(lambda: tutor().delete(tid))
        return {"ok": True}
