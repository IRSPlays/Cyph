"""Timed exam mode, syllabus coverage, and real-marks FastAPI routes."""
from __future__ import annotations

from typing import Optional

from fastapi import Depends
from pydantic import BaseModel

from .exams import ExamEngine


class ExamStartIn(BaseModel):
    subject: str
    minutes: int = 45
    limit: int = 10
    topic_id: Optional[str] = None


class ExamSubmitIn(BaseModel):
    answers: dict[str, str] = {}


class RealMarkIn(BaseModel):
    subject: str
    title: str
    score: float
    max: float
    topic_id: Optional[str] = None


def mount_exam_routes(app, svc, auth, guard, sid):
    @app.post("/study/exams/start")
    def exam_start(body: ExamStartIn, dev: dict = Depends(auth)):
        return guard(lambda: ExamEngine(svc()).start_paper(body.subject, body.minutes, body.limit, body.topic_id))

    @app.post("/study/exams/{pid}/submit")
    def exam_submit(pid: str, body: ExamSubmitIn, dev: dict = Depends(auth)):
        return guard(lambda: ExamEngine(svc()).submit_paper(pid, body.answers))

    @app.get("/study/coverage")
    def coverage_get(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return guard(lambda: ExamEngine(svc()).coverage(sid(subject)))

    @app.get("/study/real-marks")
    def real_marks_get(subject: Optional[str] = None, dev: dict = Depends(auth)):
        return guard(lambda: ExamEngine(svc()).real_marks(sid(subject)))

    @app.post("/study/real-marks")
    def real_marks_add(body: RealMarkIn, dev: dict = Depends(auth)):
        return guard(lambda: ExamEngine(svc()).log_real_mark(body.subject, body.title, body.score, body.max, body.topic_id))
