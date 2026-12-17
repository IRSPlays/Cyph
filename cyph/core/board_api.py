"""Board, presence, live-ink, and quiet-hours FastAPI routes."""
from __future__ import annotations

from typing import Any, Optional

from fastapi import Depends
from pydantic import BaseModel

from .board_agent import BoardAgent
from .board_look import Looks, picture_of
from .boards import BoardService
from .live_ink import LiveInkHub
from .presence import PresenceTracker
from .quiet import is_quiet, quiet_schedule, set_quiet_schedule


class BatchItemsIn(BaseModel):
    upserts: list[dict[str, Any]] = []
    deletes: list[str] = []
    light: bool = False                # answer with counts only, not the whole board again


class InkIn(BaseModel):
    ids: list[str] = []


class LookIn(BaseModel):
    ask: str = "check"
    question: str = ""
    ids: list[str] = []                # what was circled; empty is the whole board


class BoardAskIn(BaseModel):
    question: str = ""
    add_sticky: bool = False


class PresenceIn(BaseModel):
    view: str
    ref: str = ""


class LiveInkIn(BaseModel):
    channel: str
    kind: str = "stroke"
    payload: dict[str, Any] = {}


class QuietIn(BaseModel):
    enabled: Optional[bool] = None
    days: Optional[list[int]] = None
    start: Optional[str] = None
    end: Optional[str] = None


def mount_board_routes(app, svc, auth, guard, changed):
    hub = LiveInkHub()
    presence = PresenceTracker()
    looks = Looks()

    @app.post("/study/boards/{bid}/items/batch")
    def board_batch(bid: str, body: BatchItemsIn, dev: dict = Depends(auth)):
        return guard(lambda: BoardService(svc()).batch_items(bid, body.upserts, body.deletes, body.light))

    @app.post("/study/boards/{bid}/text")
    def board_text(bid: str, body: InkIn, dev: dict = Depends(auth)):
        return guard(lambda: BoardService(svc()).read_ink(bid, body.ids))

    @app.post("/study/boards/{bid}/ask")
    def board_ask(bid: str, body: BoardAskIn, dev: dict = Depends(auth)):
        return guard(lambda: BoardAgent(svc()).ask(bid, body.question, body.add_sticky))

    @app.post("/study/boards/{bid}/look")
    def board_look(bid: str, body: LookIn, dev: dict = Depends(auth)):
        return guard(lambda: looks.start(svc(), bid, body.ask, body.question, body.ids))

    @app.get("/study/looks/{jid}")
    def look_status(jid: str, dev: dict = Depends(auth)):
        return guard(lambda: looks.get(jid))

    @app.post("/study/looks/{jid}/stop")
    def look_stop(jid: str, dev: dict = Depends(auth)):
        return guard(lambda: looks.stop(jid))

    @app.get("/study/boards/{bid}/preview")
    def board_preview(bid: str, dev: dict = Depends(auth)):
        from .board_preview import preview_of          # the gallery card's picture of the board
        return guard(lambda: preview_of(svc().store, bid))

    @app.post("/study/boards/{bid}/picture")
    def board_picture(bid: str, body: InkIn, dev: dict = Depends(auth)):
        return guard(lambda: picture_of(svc(), bid, body.ids))

    @app.post("/study/presence")
    def presence_beat(body: PresenceIn, dev: dict = Depends(auth)):
        rec = presence.heartbeat(dev.get("id", "dev"), dev.get("name", "Device"), body.view, body.ref)
        return {"ok": True, "device": rec}

    @app.get("/study/presence")
    def presence_list(dev: dict = Depends(auth)):
        return {"devices": presence.active()}

    @app.post("/study/live-ink")
    def live_ink_push(body: LiveInkIn, dev: dict = Depends(auth)):
        pkt = hub.publish(body.channel, dev.get("id", "dev"), body.kind, body.payload)
        return pkt

    @app.get("/study/live-ink/{channel}")
    def live_ink_pull(channel: str, after: int = 0, dev: dict = Depends(auth)):
        return {"packets": hub.since(channel, after)}

    @app.get("/study/quiet")
    def quiet_get(dev: dict = Depends(auth)):
        st = svc().store
        return {"quiet": is_quiet(st), "schedule": quiet_schedule(st)}

    @app.post("/study/quiet")
    def quiet_set(body: QuietIn, dev: dict = Depends(auth)):
        st = svc().store
        sched = set_quiet_schedule(st, body.model_dump(exclude_none=True))
        changed("study")
        return {"quiet": is_quiet(st), "schedule": sched}
