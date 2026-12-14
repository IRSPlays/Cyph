"""Audio run-throughs FastAPI routes."""
from __future__ import annotations

from typing import Optional

from fastapi import Depends
from pydantic import BaseModel

from .runthrough import RunThroughEngine


class ListenIn(BaseModel):
    subject: str
    topic_id: Optional[str] = None


def mount_listen_routes(app, svc, auth, guard, sid):
    @app.post("/study/listen")
    def listen_create(body: ListenIn, dev: dict = Depends(auth)):
        return guard(lambda: RunThroughEngine(svc()).generate(body.subject, body.topic_id))

    @app.get("/study/listen")
    def listen_list(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return {"runthroughs": guard(lambda: RunThroughEngine(svc()).list_all(sid(subject)))}
