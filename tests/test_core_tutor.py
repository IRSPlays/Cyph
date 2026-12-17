"""The Tutor: he sends his working and says where he's stuck; Cyph solves it himself, checks each line, then explains one next step."""
from __future__ import annotations

import base64
import json
import threading
import time

import pytest
from fastapi.testclient import TestClient

from cyph.core.study import StudyError, StudyService, StudyStore
from cyph.core import tutor
from cyph.core.tutor import Tutor

PIC = {"mime": "image/png", "data": b"\x89PNG his working"}
READ = {"kind": "problem", "title": "Fractions equation", "subject": "Amath", "question": "Solve $\\frac{3}{x+1}+\\frac{2}{x-2}=1$",
        "lines": ["$3(x-2)+2(x+1)=(x+1)(x-2)$", "$5x-4=x^2-x-2$"], "stuck": "what comes after the last line", "missing": ""}
SOLVE = {"solution": "Bring it to one side:\n\n$$x^2-6x+2=0$$", "answer": "$x=3\\pm\\sqrt7$"}
ANSWER = {"verdict": "Yes, it is meant to be a quadratic. Both lines are right.", "marks": [{"n": 1, "mark": "ok"}, {"n": 2, "mark": "stuck"}],
          "why_title": "Why it turns quadratic", "why": "Two brackets with $x$ multiply to give $x^2$.", "step": "Get $0$ on one side: $$0=x^2-x-2-5x+4$$ What do you get?", "done": False, "cite": None}


class AI:
    """Answers by what it is asked for. `on` can change or fail one kind of question."""
    def __init__(self, **over):
        self.over, self.calls, self.lock, self.gate = over, [], threading.Lock(), None

    def kind(self, prompt):
        return next(k for k, mark in (("read", '"missing"'), ("solve", '"solution"'), ("again", '"right"'), ("answer", '"verdict"')) if mark in prompt)

    def generate(self, system, prompt, parts=(), model=None):
        k = self.kind(prompt)
        with self.lock:
            self.calls.append((k, system, prompt, list(parts)))
            n = sum(1 for c in self.calls if c[0] == k)
        if self.gate:
            self.gate(k)
        got = self.over.get(k, {"read": READ, "solve": SOLVE, "answer": ANSWER, "again": {"read": "x", "right": False, "why": "no"}}[k])
        if callable(got):
            got = got(n, prompt)
        if isinstance(got, Exception):
            raise got
        return got if isinstance(got, str) else json.dumps(got)

    def asked(self, k):
        return [c for c in self.calls if c[0] == k]

    def embed(self, texts):
        raise StudyError("no embeddings", 503)


def setup(tmp_path, ai=None, inline=True):
    ai = ai or AI()
    svc = StudyService(StudyStore(tmp_path / "study"), ai, background=False)
    return ai, svc, Tutor(svc, inline=inline)


def wait(t, tid, state="run"):
    for _ in range(300):
        got = t.thread(tid)
        if got["turns"][-1]["state"] != state:
            return got
        time.sleep(0.01)
    raise AssertionError("still " + state)


def test_he_sends_a_photo_and_gets_each_line_checked_then_one_next_step(tmp_path):
    ai, svc, t = setup(tmp_path)
    got = t.start("", "what do I do after the last step?", [PIC])
    me, cy = got["turns"]
    assert me["who"] == "me" and me["text"] == "what do I do after the last step?" and svc.store.get_file(me["pics"][0])[1] == PIC["data"]
    assert cy["who"] == "cyph" and cy["state"] == "done"
    b = cy["body"]
    assert b["verdict"].startswith("Yes") and b["lines"] == [{"t": READ["lines"][0], "mark": "ok"}, {"t": READ["lines"][1], "mark": "stuck"}]
    assert b["why_title"] == "Why it turns quadratic" and "$$0=x^2-x-2-5x+4$$" in b["step"] and not b["done"]
    assert b["question"] == READ["question"] and "x^2-6x+2=0" in b["solution"] and b["cite"] is None
    assert got["title"] == "Fractions equation" and got["subject"] == "Amath"           # he worked out both himself
    assert [s["k"] for s in cy["steps"]] == ["read", "solve", "check"] and all(s["state"] == "done" for s in cy["steps"])


def test_he_solves_it_without_being_shown_the_lines_as_truth_and_checks_against_that(tmp_path):
    ai, _, t = setup(tmp_path)
    t.start("", "stuck", [PIC])
    assert "don't trust" in ai.asked("solve")[0][2].lower() and ai.asked("solve")[0][3] == [PIC]
    p = ai.asked("answer")[0][2]
    assert SOLVE["answer"] in p and READ["lines"][1] in p and "stuck" in p and ai.asked("answer")[0][3] == [PIC]


def test_a_line_called_wrong_is_read_again_and_let_go_when_it_was_right(tmp_path):
    wrong = {**ANSWER, "verdict": "Line 2 is wrong.", "marks": [{"n": 1, "mark": "ok"}, {"n": 2, "mark": "wrong"}]}
    ai = AI(answer=lambda n, p: wrong if n == 1 else ANSWER, again={"read": "$5x-4=x^2-x-2$", "right": True, "why": "it follows"})
    _, _, t = setup(tmp_path, ai)
    b = t.start("", "", [PIC])["turns"][1]["body"]
    assert b["verdict"].startswith("Yes") and [x["mark"] for x in b["lines"]] == ["ok", "stuck"]
    assert "line 2" in ai.asked("answer")[1][2].lower() and "is right" in ai.asked("answer")[1][2]


def test_a_line_both_looks_call_wrong_stays_wrong(tmp_path):
    ai = AI(answer={**ANSWER, "verdict": "Line 2 is wrong.", "marks": [{"n": 1, "mark": "ok"}, {"n": 2, "mark": "wrong"}]})
    _, _, t = setup(tmp_path, ai)
    cy = t.start("", "", [PIC])["turns"][1]
    assert cy["body"]["lines"][1]["mark"] == "wrong" and len(ai.asked("answer")) == 1 and cy["steps"][-1]["k"] == "again"


def test_if_he_still_calls_a_right_line_wrong_he_says_he_is_not_sure(tmp_path):
    ai = AI(answer={**ANSWER, "marks": [{"n": 1, "mark": "ok"}, {"n": 2, "mark": "wrong"}]}, again={"read": "x", "right": True, "why": ""})
    _, _, t = setup(tmp_path, ai)
    b = t.start("", "", [PIC])["turns"][1]["body"]
    assert b["lines"][1]["mark"] == "stuck" and len(ai.asked("answer")) == 2


def test_a_typed_idea_question_needs_no_solving(tmp_path):
    ai = AI(read={**READ, "kind": "idea", "question": "", "lines": [], "title": "Why sine repeats"}, answer={**ANSWER, "marks": [], "done": False})
    _, _, t = setup(tmp_path, ai)
    cy = t.start("Amath", "why does sine repeat", [])["turns"][1]
    assert cy["state"] == "done" and not ai.asked("solve") and cy["body"]["solution"] == "" and cy["body"]["lines"] == []


def test_a_typed_problem_is_solved_first(tmp_path):
    ai, _, t = setup(tmp_path)
    t.start("Amath", "solve 3/(x+1)+2/(x-2)=1", [])
    assert [c[0] for c in ai.calls] == ["read", "solve", "answer"] and READ["question"] in ai.asked("solve")[0][2]


def test_when_the_question_is_not_in_the_photo_he_asks_for_it(tmp_path):
    ai = AI(read={**READ, "question": "", "missing": "I can see your working but not the question. Send a photo of the question too."})
    _, _, t = setup(tmp_path, ai)
    b = t.start("", "", [PIC])["turns"][1]["body"]
    assert b["verdict"].startswith("I can see your working") and b["solution"] == "" and not ai.asked("answer")


def test_his_next_line_is_checked_against_the_same_solution(tmp_path):
    ai, svc, t = setup(tmp_path)
    tid = t.start("", "", [PIC])["id"]
    ai.over["read"] = {**READ, "same": True, "lines": ["$x^2-6x+2=0$"]}
    ai.over["answer"] = {**ANSWER, "verdict": "That's it.", "marks": [{"n": 1, "mark": "ok"}]}
    got = t.say(tid, "", [PIC])
    assert len(got["turns"]) == 4 and got["turns"][3]["body"]["lines"] == [{"t": "$x^2-6x+2=0$", "mark": "ok"}]
    assert len(ai.asked("solve")) == 1 and "x^2-6x+2=0" in got["turns"][3]["body"]["solution"]
    assert "Yes, it is meant to be a quadratic" in ai.asked("answer")[1][2]              # he remembers what he said


def test_a_new_question_in_the_same_chat_is_solved_afresh(tmp_path):
    ai, _, t = setup(tmp_path)
    tid = t.start("", "", [PIC])["id"]
    ai.over["read"] = {**READ, "same": False, "question": "Differentiate $x^3$"}
    t.say(tid, "now this one", [PIC])
    assert len(ai.asked("solve")) == 2


def test_a_typed_follow_up_is_not_solved_again_and_still_has_his_lines(tmp_path):
    ai, _, t = setup(tmp_path)
    tid = t.start("", "", [PIC])["id"]
    ai.over["read"] = {**READ, "same": True, "lines": []}
    got = t.say(tid, "why is line 2 like that?", [])
    assert len(ai.asked("solve")) == 1 and got["turns"][-1]["body"]["question"] == READ["question"]
    p = ai.asked("answer")[-1][2]
    assert READ["lines"][1] in p.split("Earlier in this chat")[0] and "where he stopped" in p
    t.say(tid, "", [], want="differently")
    assert READ["lines"][1] in ai.asked("answer")[-1][2] and len(ai.asked("read")) == 2         # nothing new to read


def test_a_typed_new_question_is_solved_and_the_old_solution_goes(tmp_path):
    ai, _, t = setup(tmp_path)
    tid = t.start("", "", [PIC])["id"]
    ai.over["read"] = {**READ, "same": False, "question": "Solve $x^2=9$", "lines": []}
    ai.over["solve"] = {"solution": "Root both sides", "answer": "$x=\\pm3$"}
    b = t.say(tid, "new one: solve x^2=9", [])["turns"][-1]["body"]
    assert b["question"] == "Solve $x^2=9$" and b["solution"] == "Root both sides"
    assert ai.asked("solve")[-1][3] == [] and READ["lines"][0] not in ai.asked("answer")[-1][2].split("Earlier in this chat")[0]


def test_the_question_typed_after_he_was_asked_for_it_is_solved_with_his_photo(tmp_path):
    ai = AI(read={**READ, "question": "", "missing": "Send me the question too."})
    _, _, t = setup(tmp_path, ai)
    tid = t.start("", "", [PIC])["id"]
    ai.over["read"] = READ
    b = t.say(tid, "Solve 3/(x+1)+2/(x-2)=1", [])["turns"][-1]["body"]
    assert b["solution"] and [x["mark"] for x in b["lines"]] == ["ok", "stuck"]
    assert ai.asked("read")[-1][3] == [PIC] and ai.asked("answer")[-1][3] == [PIC]


def test_a_photo_that_was_never_answered_is_still_looked_at(tmp_path):
    ai = AI(read=lambda n, p: StudyError("down", 502) if n == 1 else READ)
    _, _, t = setup(tmp_path, ai)
    tid = t.start("", "", [PIC])["id"]
    assert t.thread(tid)["turns"][-1]["state"] == "error"
    t.say(tid, "hello? I'm stuck on line 2", [])
    assert ai.asked("read")[-1][3] == [PIC]


def test_the_same_message_sent_twice_is_one_question(tmp_path):
    """The phone gives up on a slow upload after 30 seconds, though it got here: he taps Send again."""
    hold = threading.Event()
    ai = AI()
    ai.gate = lambda k: hold.wait(5)
    _, _, t = setup(tmp_path, ai, inline=False)
    a = t.start("", "stuck", [PIC])["id"]
    assert t.start("", "stuck", [PIC])["id"] == a and len(t.threads()) == 1
    assert t.start("", "stuck", [{**PIC, "data": b"another"}])["id"] != a
    assert len(t.say(a, "stuck", [PIC])["turns"]) == 2
    with pytest.raises(StudyError):
        t.say(a, "something else", [])
    hold.set()
    wait(t, a)


def test_explain_differently_keeps_the_step_and_says_so(tmp_path):
    ai, _, t = setup(tmp_path)
    tid = t.start("", "", [PIC])["id"]
    got = t.say(tid, "", [], want="differently")
    assert got["turns"][2]["text"] == "Explain it differently" and "different" in ai.asked("answer")[1][2]


def test_a_note_is_named_only_when_it_holds_the_words_he_quotes(tmp_path):
    ai, svc, t = setup(tmp_path)
    nid = svc.save_note("Amath", "Quadratics", "To solve a quadratic equation get zero on one side first, then factorise or use the formula.", "typed")["id"]
    ai.over["answer"] = {**ANSWER, "cite": {"n": 1, "quote": "get zero on one side first"}}
    ai.over["read"] = {**READ, "question": "Solve the quadratic equation"}
    b = t.start("Amath", "", [PIC])["turns"][1]["body"]
    assert b["cite"] == {"note_id": nid, "title": "Quadratics", "quote": "get zero on one side first"}
    ai.over["answer"] = {**ANSWER, "cite": {"n": 1, "quote": "always complete the square"}}
    assert t.start("Amath", "", [PIC])["turns"][1]["body"]["cite"] is None


def test_a_failed_solve_does_not_lose_the_answer(tmp_path):
    ai = AI(solve=StudyError("The AI could not answer", 502))
    _, _, t = setup(tmp_path, ai)
    cy = t.start("", "", [PIC])["turns"][1]
    assert cy["state"] == "done" and cy["body"]["solution"] == "" and "work it out yourself" in ai.asked("answer")[0][2].lower()


def test_the_full_solution_is_made_when_there_is_none_yet(tmp_path):
    ai = AI(solve=lambda n, p: StudyError("busy", 502) if n == 1 else SOLVE)
    _, _, t = setup(tmp_path, ai)
    got = t.start("", "", [PIC])
    got = t.solution(got["id"])
    assert "x^2-6x+2=0" in got["turns"][-1]["body"]["solution"] and len(got["turns"]) == 2 and got["turns"][-1]["state"] == "done"


def test_out_of_requests_is_said_plainly_and_can_be_tried_again(tmp_path):
    ai = AI(read=StudyError("Today's free AI requests are used up; they reset at 8 am.", 429))
    _, _, t = setup(tmp_path, ai)
    got = t.start("", "help", [PIC])
    assert got["turns"][1]["state"] == "error" and "8 am" in got["turns"][1]["error"]
    del ai.over["read"]
    got = t.retry(got["id"])
    assert len(got["turns"]) == 2 and got["turns"][1]["state"] == "done" and got["turns"][1]["error"] == ""


def test_stop_ends_it_and_one_question_at_a_time(tmp_path):
    ai, _, t = setup(tmp_path, inline=False)
    go = threading.Event()
    ai.gate = lambda k: go.wait(3)
    tid = t.start("", "help", [PIC])["id"]
    with pytest.raises(StudyError) as e:
        t.say(tid, "and?", [])
    assert e.value.code == 409
    assert t.stop(tid)["turns"][1]["state"] == "stopped"
    go.set()
    time.sleep(0.15)
    assert t.thread(tid)["turns"][1]["state"] == "stopped" and not ai.asked("answer")
    t.retry(tid)
    assert wait(t, tid)["turns"][1]["state"] == "done"


def test_a_restart_in_the_middle_is_owned_up_to(tmp_path):
    ai, svc, t = setup(tmp_path)
    tid = t.start("", "help", [PIC])["id"]
    svc.store.run("UPDATE tutor_turns SET state='run', body='{}' WHERE who='cyph'")
    again = Tutor(svc, inline=True)
    got = again.thread(tid)["turns"][1]
    assert got["state"] == "error" and "restarted" in got["error"]
    assert again.retry(tid)["turns"][1]["state"] == "done"


def test_the_list_is_newest_first_and_a_deleted_one_takes_its_photos(tmp_path):
    ai, svc, t = setup(tmp_path)
    a = t.start("Amath", "one", [PIC])
    svc.store.run("UPDATE tutor_threads SET updated='2020-01-01T00:00:00+08:00' WHERE id=?", (a["id"],))
    b = t.start("Amath", "two", [])
    assert [x["id"] for x in t.threads()] == [b["id"], a["id"]] and t.threads()[0]["state"] == "done" and t.threads()[0]["solved"] is False
    fid = a["turns"][0]["pics"][0]
    t.delete(a["id"])
    assert [x["id"] for x in t.threads()] == [b["id"]] and svc.store.get_file(fid) is None and not (svc.store.folder / "files" / fid).exists()
    with pytest.raises(StudyError) as e:
        t.thread(a["id"])
    assert e.value.code == 404


def test_rename_move_and_a_removed_subject_keeps_the_chat(tmp_path):
    ai, svc, t = setup(tmp_path)
    tid = t.start("Amath", "one", [])["id"]
    assert t.edit(tid, title="Partial fractions", subject="Chemistry")["subject"] == "Chemistry"
    svc.store.remove_subject(svc.store.subject("Chemistry")["id"])
    got = t.thread(tid)
    assert got["title"] == "Partial fractions" and got["subject"] == "" and got["subject_id"] is None


def test_nothing_to_go_on_is_refused(tmp_path):
    _, _, t = setup(tmp_path)
    with pytest.raises(StudyError):
        t.start("Amath", "  ", [])


def test_the_routes(tmp_path):
    from cyph.core.app import Deps, create_app
    from cyph.core.devices import DeviceStore
    from cyph.core.limiter import Limiter
    from cyph.memory import MemoryStore
    ai, svc, _ = setup(tmp_path)
    devices = DeviceStore(tmp_path / "devices.db")
    c = TestClient(create_app(Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *a: None,
                                   pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=svc)))
    try:
        assert c.get("/study/tutor/threads").status_code == 401
        h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
        img = {"mime": "image/png", "data": base64.b64encode(PIC["data"]).decode()}
        r = c.post("/study/tutor/threads", headers=h, json={"text": "stuck", "images": [img]})
        assert r.status_code == 200
        tid = r.json()["id"]
        for _ in range(300):
            got = c.get(f"/study/tutor/threads/{tid}", headers=h).json()
            if got["turns"][-1]["state"] != "run":
                break
            time.sleep(0.01)
        assert got["turns"][-1]["state"] == "done"
        assert c.get("/study/tutor/threads", headers=h).json()["threads"][0]["id"] == tid
        assert c.post(f"/study/tutor/threads/{tid}/say", headers=h, json={"text": "why?"}).status_code == 200
        assert c.post(f"/study/tutor/threads/{tid}/stop", headers=h).status_code == 200
        assert c.post(f"/study/tutor/threads/{tid}/retry", headers=h).status_code in (200, 409)
        assert c.post(f"/study/tutor/threads/{tid}/solution", headers=h).status_code in (200, 409)
        assert c.patch(f"/study/tutor/threads/{tid}", headers=h, json={"title": "T"}).json()["title"] == "T"
        assert c.delete(f"/study/tutor/threads/{tid}", headers=h).json() == {"ok": True}
        assert c.get(f"/study/tutor/threads/{tid}", headers=h).status_code == 404
        assert c.post("/study/tutor/threads", headers=h, json={"text": ""}).status_code == 422
    finally:
        devices.close()


def test_he_is_spoken_to_not_about():
    assert tutor._you("His line 3 is right, so his working holds.") == "Your line 3 is right, so your working holds."
    assert tutor._you("Newton published his laws in 1687.") == "Newton published his laws in 1687."


def test_his_lines_read_without_dollar_signs_stay_maths_for_him_and_for_the_check(tmp_path):
    # what the model really sent on 2026-12-17: LaTeX lines with no $...$ (one even with an undoubled \frac)
    raw = ('{"kind": "problem", "title": "Indices", "subject": "Amath", "question": "Simplify $\\\\frac{1}{1-2^{m-n}}-\\\\frac{1}{2^{n-m}-1}$", '
           '"lines": ["\\\\frac{1}{1-2^{m-n}}-\\\\frac{1}{2^{n-m}-1}", "=\\frac{2^{n-m}-1-1+2^{m-n}}{(1-2^{m-n})(2^{n-m}-1)}", "so x = 2"], '
           '"stuck": "", "missing": ""}')
    ai, _, t = setup(tmp_path, AI(read=raw))
    got = t.start("", "where did I go wrong", [PIC])
    lines = [l["t"] for l in got["turns"][1]["body"]["lines"]]
    assert lines == ["$\\frac{1}{1-2^{m-n}}-\\frac{1}{2^{n-m}-1}$", "$=\\frac{2^{n-m}-1-1+2^{m-n}}{(1-2^{m-n})(2^{n-m}-1)}$", "so x = 2"]
    assert lines[0] in ai.asked("answer")[0][2] and lines[1] in ai.asked("answer")[0][2]
    assert "$...$" in ai.asked("read")[0][2]                      # and it is asked for them that way in the first place
