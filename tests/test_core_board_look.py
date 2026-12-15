"""Cyph looks at what was circled, or reads the whole board a part at a time, and only calls something wrong after a second look."""
from __future__ import annotations

import json
import threading
import time

import pytest
from fastapi.testclient import TestClient

from cyph.core import board_look
from cyph.core.board_look import Looks, tidy
from cyph.core.study import StudyError, StudyService, StudyStore


def ink(iid, x, y, w=20, h=20):
    return {"id": iid, "kind": "stroke", "x": x, "y": y, "w": w, "h": h, "data": {"pts": [[0, 0], [w, h]], "c": "#0000ff", "w": 3, "k": "pen"}}


def word(name, x, y, n=5):
    return [ink(f"{name}{i}", x + i * 26, y) for i in range(n)]


class AI:
    """Answers from the prompt: a first look finds `wrong`, a second look agrees unless told otherwise."""
    def __init__(self, wrong=(), second=None, fail=None):
        self.wrong, self.second, self.fail, self.calls, self.lock = list(wrong), second, fail, [], threading.Lock()

    def generate(self, system, prompt, parts=(), model=None):
        with self.lock:
            self.calls.append((system, prompt, list(parts)))
            n = len(self.calls)
        if self.fail and self.fail(n, prompt):
            raise self.fail(n, prompt)
        if '"readings"' in prompt:
            return json.dumps(self.second or {"readings": [{"read": "(270, 1)", "right": False}], "note": "You wrote 1, but it is \u22121."})
        if '"wrong"' in prompt:
            return json.dumps({"good": "Your curve is right.", "checked": [{"tag": "T1", "read": "x", "ok": True}, {"tag": "T2", "read": "y", "ok": False}], "wrong": self.wrong})
        return json.dumps({"reply": "Sine is the $y$-value, so it goes below zero.", "note": "sin 270\u00b0 = \u22121"})


def setup(tmp_path, ai, items=None, **kw):
    st = StudyStore(tmp_path / "study.db")
    svc = StudyService(st, ai, background=False)
    bd = st.add_board(st.subject("Chemistry")["id"], "Trig")
    st.put_items(bd["id"], items if items is not None else word("a", 100, 100) + word("b", 100, 300))
    return svc, bd["id"], Looks(inline=kw.get("inline", True))


def test_he_only_looks_at_what_was_circled_twice_over(tmp_path):
    ai = AI()
    svc, bid, looks = setup(tmp_path, ai)
    r = looks.start(svc, bid, "check", ids=["a0", "a1", "a2"])
    assert r["state"] == "done" and r["finds"] == [] and len(r["parts"]) == 1
    assert len(ai.calls) == 1 and len(ai.calls[0][2]) == 2                  # the clean close-up, and the same with tags
    assert r["parts"][0]["x"] == 100 and r["parts"][0]["w"] == 72


def test_a_mistake_is_looked_at_again_and_points_at_the_writing(tmp_path):
    ai = AI(wrong=[{"tag": "T2", "note": "It should be \u22121."}])
    svc, bid, looks = setup(tmp_path, ai)
    r = looks.start(svc, bid, "check")
    assert len(ai.calls) == 2
    assert "never a mistake" in ai.calls[1][1]                              # spelling and half sentences
    assert "It should be" not in ai.calls[1][1]                             # the second look is not told what the first one thought
    f = r["finds"][0]
    assert f["of"] == [f"b{i}" for i in range(5)] and (f["x"], f["y"]) == (100, 300)
    assert f["note"] == "You wrote 1, but it is \u22121."
    assert r["reply"] == "Your curve is right. One thing is off."


@pytest.mark.parametrize("second", [
    {"readings": [{"read": "146", "right": False}, {"read": "196", "right": True}], "note": "It is negative."},
    {"readings": [], "note": "It is negative."}, {"nonsense": 1}])
def test_a_mistake_the_second_look_does_not_agree_with_is_never_mentioned(tmp_path, second):
    svc, bid, looks = setup(tmp_path, AI(wrong=[{"tag": "T2", "note": "It should be \u22121."}], second=second))
    r = looks.start(svc, bid, "check")
    assert r["finds"] == [] and "off" not in r["reply"]


def test_when_the_second_look_fails_he_says_he_is_not_sure(tmp_path):
    ai = AI(wrong=[{"tag": "T2", "note": "x"}], fail=lambda n, p: StudyError("busy", 502) if '"readings"' in p else None)
    svc, bid, looks = setup(tmp_path, ai)
    r = looks.start(svc, bid, "check")
    assert r["finds"] == [] and "not sure about one" in r["reply"]


def test_a_tag_that_is_not_there_is_ignored(tmp_path):
    svc, bid, looks = setup(tmp_path, AI(wrong=[{"tag": "T99", "note": "x"}, "junk", {"tag": "T1", "note": ""}]))
    assert looks.start(svc, bid, "check")["finds"] == []


BIG = [s for n in range(3) for r in range(8) for s in word(f"p{n}{r}", n * 2500, r * 60, 12)]


def test_a_big_board_is_read_a_part_at_a_time(tmp_path):
    ai = AI()
    svc, bid, looks = setup(tmp_path, ai, BIG)
    r = looks.start(svc, bid, "check")
    assert len(r["parts"]) == 3 and [p["state"] for p in r["parts"]] == ["done"] * 3 and len(ai.calls) == 3
    assert "nothing wrong" in r["reply"]


def test_a_part_he_could_not_read_is_admitted(tmp_path):
    svc, bid, looks = setup(tmp_path, AI(fail=lambda n, p: StudyError("busy", 502) if n == 1 else None), BIG)
    r = looks.start(svc, bid, "check")
    assert sorted(p["state"] for p in r["parts"]) == ["done", "done", "lost"]
    assert r["state"] == "done" and "couldn't read 1 of the 3 parts" in r["reply"]


def test_nothing_read_is_an_error_not_a_clean_bill(tmp_path):
    svc, bid, looks = setup(tmp_path, AI(fail=lambda n, p: StudyError("Today's free AI requests are used up; they reset at 8 am.", 429)), BIG)
    r = looks.start(svc, bid, "check")
    assert r["state"] == "error" and "used up" in r["error"]


def test_an_answer_that_is_not_json_counts_as_not_read(tmp_path):
    ai = AI()
    ai.generate = lambda *a, **k: "sorry"
    svc, bid, looks = setup(tmp_path, ai)
    assert looks.start(svc, bid, "check")["state"] == "error"


def test_his_own_question_and_an_explanation(tmp_path):
    ai = AI()
    svc, bid, looks = setup(tmp_path, ai)
    r = looks.start(svc, bid, "own", "Why does it go below zero?", ids=["a0"])
    assert "Why does it go below zero?" in ai.calls[0][1]
    assert r["reply"] == "Sine is the $y$-value, so it goes below zero." and r["note"] == "sin 270\u00b0 = \u22121"
    assert looks.start(svc, bid, "explain", ids=["a0"])["state"] == "done"


def test_what_next_sees_the_whole_board_in_one_go(tmp_path):
    ai = AI()
    svc, bid, looks = setup(tmp_path, ai, BIG)
    looks.start(svc, bid, "next")
    assert len(ai.calls) == 1 and len(ai.calls[0][2]) == 3


def test_typed_words_go_along_and_his_own_notes_do_not(tmp_path):
    ai = AI()
    svc, bid, looks = setup(tmp_path, ai, word("a", 100, 100) + [
        {"id": "t", "kind": "text", "x": 100, "y": 200, "w": 200, "h": 40, "data": {"text": "cos \u03b8 = 1"}},
        {"id": "c", "kind": "sticky", "x": 100, "y": 300, "w": 200, "h": 40, "data": {"text": "SECRET", "from": "cyph"}}])
    looks.start(svc, bid, "check")
    assert "cos \u03b8 = 1" in ai.calls[0][1] and "SECRET" not in ai.calls[0][1]


def test_nothing_there_and_silly_asks(tmp_path):
    svc, bid, looks = setup(tmp_path, AI(), [])
    for kw in (dict(ask="check"), dict(ask="check", ids=["gone"]), dict(ask="dance"), dict(ask="own", question=" ")):
        with pytest.raises(StudyError):
            looks.start(svc, bid, **kw)


def test_it_runs_on_its_own_and_can_be_stopped(tmp_path):
    gate = threading.Event()
    ai = AI()
    real = ai.generate
    ai.generate = lambda *a, **k: (gate.wait(5), real(*a, **k))[1]
    svc, bid, looks = setup(tmp_path, ai, BIG * 1, inline=False)
    r = looks.start(svc, bid, "check")
    assert r["state"] == "run"
    assert looks.stop(r["id"])["state"] == "stopped"
    gate.set()
    time.sleep(0.2)
    assert looks.get(r["id"])["state"] == "stopped"
    r2 = looks.start(svc, bid, "check")
    for _ in range(100):
        if looks.get(r2["id"])["state"] != "run":
            break
        time.sleep(0.02)
    assert looks.get(r2["id"])["state"] == "done"
    with pytest.raises(StudyError):
        looks.get("nope")


def test_maths_stays_as_latex_the_app_can_draw():
    assert tidy(r"\(a \times b\) and \[x^2\]") == r"$a \times b$ and $$x^2$$"
    assert tidy(r"**$\sin 270^\circ$** is __-1__") == "$\\sin 270^\\circ$ is \u22121"
    assert tidy("$\x0crac{1}{2}$") == r"$\frac{1}{2}$"                          # JSON ate the backslash
    assert tidy(r"\theta is 2 \times 45^\circ") == "\u03b8 is 2 \u00d7 45\u00b0"               # no dollars round it: plain symbols
    assert tidy("a well-known fact costs $5") == "a well-known fact costs $5"


def test_a_maths_note_is_never_cut_in_the_middle():
    long = "Use $" + "x+" * 200 + "1$ here."
    assert tidy(long, 60).count("$") % 2 == 0
    assert len(tidy("word " * 100, 60)) <= 61


def test_a_mistake_shows_as_soon_as_it_is_sure_not_at_the_end(tmp_path):
    ai, gate = AI(wrong=[{"tag": "T1", "note": "a"}, {"tag": "T2", "note": "b"}]), threading.Event()
    real, seconds = ai.generate, []

    def slow(system, prompt, parts=(), model=None):
        if '"readings"' in prompt:
            seconds.append(1)
            if len(seconds) == 2:
                gate.wait(5)
        return real(system, prompt, parts)
    ai.generate = slow
    svc, bid, looks = setup(tmp_path, ai, inline=False)
    r = looks.start(svc, bid, "check")
    for _ in range(100):
        r = looks.get(r["id"])
        if r["finds"] and len(seconds) == 2:
            break
        time.sleep(0.02)
    assert r["state"] == "run" and len(r["finds"]) == 1 and r["again"] == 1 and len(seconds) == 2     # both second looks at once
    gate.set()
    for _ in range(100):
        r = looks.get(r["id"])
        if r["state"] != "run":
            break
        time.sleep(0.02)
    assert len(r["finds"]) == 2 and r["again"] == 0


def test_he_thinks_as_long_as_the_board_is_set_to(tmp_path):
    ai, seen = AI(), []
    ai.generate_at = lambda effort, system, prompt, parts=(): (seen.append(effort), ai.generate(system, prompt, parts))[1]
    svc, bid, looks = setup(tmp_path, ai)
    looks.start(svc, bid, "check")
    looks.start(svc, bid, "explain", ids=["a0"])
    from cyph.core import board_look
    assert seen == [board_look.QUICK, board_look.QUICK]


def test_the_routes(tmp_path):
    from cyph.core.app import Deps, create_app
    from cyph.core.devices import DeviceStore
    from cyph.core.limiter import Limiter
    from cyph.memory import MemoryStore
    svc, bid, _ = setup(tmp_path, AI(wrong=[{"tag": "T2", "note": "It should be \u22121."}]))
    devices = DeviceStore(tmp_path / "devices.db")
    c = TestClient(create_app(Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *a: None,
                                   pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)))
    try:
        assert c.post(f"/study/boards/{bid}/look", json={"ask": "check"}).status_code == 401
        h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
        r = c.post(f"/study/boards/{bid}/look", headers=h, json={"ask": "check", "ids": []})
        assert r.status_code == 200
        for _ in range(200):
            got = c.get(f"/study/looks/{r.json()['id']}", headers=h).json()
            if got["state"] != "run":
                break
            time.sleep(0.02)
        assert got["state"] == "done" and len(got["finds"]) == 1
        assert c.get("/study/looks/nope", headers=h).status_code == 404
        assert c.post(f"/study/looks/{r.json()['id']}/stop", headers=h).json()["state"] == "done"
        p = c.post(f"/study/boards/{bid}/picture", headers=h, json={"ids": ["a0", "a1"]}).json()
        assert p["mime"] == "image/jpeg" and len(p["data"]) > 100
    finally:
        devices.close()


def test_when_both_looks_agree_but_the_second_gives_no_words_the_first_ones_are_used(tmp_path):
    ai = AI(wrong=[{"tag": "T2", "note": "It should be \u22121."}], second={"readings": [{"read": "x", "right": False}], "note": ""})
    svc, bid, looks = setup(tmp_path, ai)
    assert looks.start(svc, bid, "check")["finds"][0]["note"] == "It should be \u22121."


def test_an_answer_that_came_out_garbled_is_asked_for_once_more(tmp_path):
    ai = AI()
    real, n = ai.generate, []
    ai.generate = lambda *a, **k: (n.append(1), "sorry" if len(n) == 1 else real(*a, **k))[1]
    svc, bid, looks = setup(tmp_path, ai)
    assert looks.start(svc, bid, "check")["state"] == "done" and len(n) == 2


def test_all_looks_together_never_ask_more_than_a_few_things_at_once(tmp_path, monkeypatch):
    from cyph.core import board_look
    monkeypatch.setattr(board_look, "AT_ONCE", 2)
    ai, busy, most, lock = AI(), [0], [0], threading.Lock()
    real = ai.generate

    def slow(*a, **k):
        with lock:
            busy[0] += 1
            most[0] = max(most[0], busy[0])
        time.sleep(0.4)
        with lock:
            busy[0] -= 1
        return real(*a, **k)
    ai.generate = slow
    svc, bid, _ = setup(tmp_path, ai, BIG)
    other = svc.store.add_board(None, "Other")["id"]
    svc.store.put_items(other, [dict(i, id="o" + i["id"]) for i in BIG])
    looks = Looks()
    jobs = [looks.start(svc, b, "check")["id"] for b in (bid, other)]
    for _ in range(600):
        if all(looks.get(j)["state"] != "run" for j in jobs):
            break
        time.sleep(0.02)
    assert all(looks.get(j)["state"] == "done" for j in jobs) and most[0] == 2


def test_stop_gives_up_the_request_that_is_running(tmp_path):
    from cyph import openrouter
    ai, seen = AI(), []

    def wait(*a, **k):
        for _ in range(200):
            if openrouter.given_up():
                seen.append(1)
                raise openrouter.GivenUp()
            time.sleep(0.01)
        return "{}"
    ai.generate = wait
    svc, bid, looks = setup(tmp_path, ai, inline=False)
    r = looks.start(svc, bid, "check")
    time.sleep(0.05)
    looks.stop(r["id"])
    time.sleep(0.2)
    assert seen == [1] and looks.get(r["id"])["state"] == "stopped"


def test_writing_on_a_picture_is_seen_with_the_picture(tmp_path):
    import io
    from PIL import Image
    ai = AI()
    svc, bid, looks = setup(tmp_path, ai, [])
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), (200, 30, 30)).save(buf, "PNG")
    fid = svc.store.put_file("w.png", "image/png", buf.getvalue())
    svc.store.put_items(bid, [{"id": "pic", "kind": "image", "x": 0, "y": 0, "w": 800, "h": 1130, "data": {"file_id": fid}}, ink("a", 100, 100)])
    r = looks.start(svc, bid, "check")
    assert r["parts"][0]["h"] >= 1130
    looks.start(svc, bid, "explain", ids=["a"])                              # circled only the ink: the picture under it still shows
    part = ai.calls[-1][2][0]
    assert part["mime"] == "image/jpeg"                                      # a photo as PNG is megabytes
    px = Image.open(io.BytesIO(part["data"])).convert("RGB").getpixel((2, 2))
    assert px[0] > 170 and px[1] < 80


def test_a_few_lines_are_checked_quickly_and_a_crowded_part_gets_longer():
    """Measured on his board (2026-12-15): capped thinking caught the wrong sine in a third of the time, but missed the wrong graph."""
    ink = lambda n: [{"kind": "stroke"}] * n
    assert board_look.check_think(ink(28)) == board_look.QUICK and board_look.QUICK.isdigit()
    assert board_look.check_think(ink(282)) == "low"
    assert board_look.check_think(ink(5) + [{"kind": "image"}]) == "low"          # a PDF page or a photo: nobody knows how much is on it
