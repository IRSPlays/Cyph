"""Cards in a session are mixed across topics: not a whole topic's worth in a row (interleaving beats blocking)."""
from datetime import timedelta

from cyph.core.session import interleave
from cyph.core.study import today

from tests.test_core_mission import Mission


def test_interleave_takes_one_from_each_topic_in_turn_and_keeps_each_topics_order():
    cs = [{"id": i, "topic_id": t} for i, t in [("a1", "A"), ("a2", "A"), ("a3", "A"), ("b1", "B"), ("c1", "C"), ("c2", "C")]]
    assert [c["id"] for c in interleave(cs)] == ["a1", "b1", "c1", "a2", "c2", "a3"]
    assert interleave([]) == []


class TestMixedCards(Mission):
    def make(self, topic, n, due=False):
        out, tid = [], self.store.topic(self.chem, topic, create=True)      # its own topic, never folded into another
        for i in range(n):
            c = self.store.add_card(self.chem, f"{topic} Q{i}", f"A{i}", "approved", topic)
            self.store.run("UPDATE cards SET topic_id=? WHERE id=?", (tid, c["id"]))
            if due:
                self.store.run("UPDATE cards SET stability=5, difficulty=5, last_review=?, due=? WHERE id=?",
                               ((today() - timedelta(days=10)).isoformat(), (today() - timedelta(days=1)).isoformat(), c["id"]))
            out.append(c)
        return out

    def topics_of(self, ids):
        return [self.store.one("SELECT topic_id FROM cards WHERE id=?", (i,))["topic_id"] for i in ids]

    def test_new_cards_come_in_chapter_groups_and_no_chapter_takes_the_whole_sitting(self):
        self.make("Titration", 8)                       # one page made 8 cards first
        self.make("Mole concept", 2)
        got = self.topics_of(self.eng.plan(minutes=5)["cards"])
        self.assertEqual(len(set(got)), 2, got)
        self.assertEqual(sum(a != b for a, b in zip(got, got[1:])), 2, got)     # group, group, back to the longer one

    def test_due_cards_are_mixed_in_the_session(self):
        self.make("Titration", 4, due=True)
        self.make("Rates", 3, due=True)
        p = self.eng.plan(minutes=5)
        got = self.topics_of(p["cards"])
        self.assertFalse(any(a == b for a, b in zip(got[:6], got[1:6])), got)   # no two in a row while both topics have cards
        sid = self.eng.start("desk", minutes=5)["id"]
        self.assertEqual([st["card"] for st in self.eng._session(sid)["steps"] if st["type"] == "card"], p["cards"])   # the session keeps that order


def test_the_cards_panel_hands_out_due_cards_mixed_too(tmp_path):
    from fastapi.testclient import TestClient
    from cyph.core.app import Deps, create_app
    from cyph.core.devices import DeviceStore
    from cyph.core.limiter import Limiter
    from cyph.core.study import StudyService, StudyStore
    from cyph.memory import MemoryStore
    st = StudyStore(tmp_path / "study.db")
    chem = st.subject("Chemistry")["id"]
    for name, n in (("Titration", 3), ("Rates", 3)):
        tid = st.topic(chem, name, create=True)
        for i in range(n):
            c = st.add_card(chem, f"{name} {i}", "a", "approved")
            st.run("UPDATE cards SET topic_id=?, due=?, last_review=?, stability=5, difficulty=5 WHERE id=?",
                   (tid, (today() - timedelta(days=1)).isoformat(), (today() - timedelta(days=10)).isoformat(), c["id"]))
    devices = DeviceStore(tmp_path / "devices.db")
    deps = Deps(devices=devices, planner=None, store=MemoryStore(tmp_path / "mem.db"), brain=None, log=lambda *a: None,
                pair_limiter=Limiter(5, 600, 900), auth_limiter=Limiter(30, 60, 300), hub=None, study=StudyService(st, None, background=False))
    c = TestClient(create_app(deps))
    h = {"Authorization": "Bearer " + c.post("/pair", json={"code": devices.new_pair_code(), "name": "iPad"}).json()["token"]}
    try:
        got = [x["topic_id"] for x in c.get("/study/due", headers=h).json()["cards"]]
        assert len(got) == 6 and not any(a == b for a, b in zip(got, got[1:])), got
    finally:
        devices.close()
