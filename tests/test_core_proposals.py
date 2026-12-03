from pathlib import Path

from tests.test_core_sync import SyncCase

from cyph.core.proposals import Proposals
from cyph.core.toolbox import ToolBox
from cyph.memory import Rejected


class TestProposals(SyncCase):
    def setUp(self):
        super().setUp()
        self.props = Proposals(Path(self.tmp.name) / "proposals.json")
        self.deps.proposals = self.props

    def test_model_proposes_and_a_person_decides(self):
        tb = ToolBox(self.planner, proposals=self.props)
        self.assertIn("memory_propose", [t["function"]["name"] for t in tb.tools()])
        self.assertNotIn("memory_propose", [t["function"]["name"] for t in ToolBox(self.planner).tools()])
        res = tb.run("memory_propose", {"file": "user", "text": "Plays Valorant on Fridays", "why": "he said so"})
        self.assertEqual(res["proposed"], "Plays Valorant on Fridays")
        self.assertIn("error", tb.run("memory_propose", {"file": "user", "text": "my api key is AIzaSyA1234567890123456789012345"}))
        self.assertIn("error", tb.run("memory_propose", {"file": "nope", "text": "x"}))
        h = self.headers()
        items = self.client.get("/memory/proposals", headers=h).json()["proposals"]
        self.assertEqual([p["text"] for p in items], ["Plays Valorant on Fridays"])
        self.assertEqual(self.client.get("/memory/user", headers=h).json()["entries"], [])      # nothing saved yet
        r = self.client.post(f"/memory/proposals/{items[0]['id']}/accept", headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.client.get("/memory/user", headers=h).json()["entries"], ["Plays Valorant on Fridays"])
        self.assertEqual(self.client.get("/memory/proposals", headers=h).json()["proposals"], [])
        self.assertEqual(self.client.post(f"/memory/proposals/{items[0]['id']}/accept", headers=h).status_code, 404)

    def test_reject_drops_it_and_duplicates_are_not_stacked(self):
        a = self.props.add("people", "Mochi is his cat")
        with self.assertRaises(Rejected):
            self.props.add("people", "mochi is his cat")
        self.assertEqual(self.client.post(f"/memory/proposals/{a['id']}/reject", headers=self.headers()).json()["applied"], 0)
        self.assertEqual(self.props.list(), [])

    def test_about_picks_the_file_and_names_the_person(self):
        tb = ToolBox(self.planner, proposals=self.props)
        h = self.headers()
        res = tb.run("memory_propose", {"about": "person", "who": "Adam", "text": "Adam: classmate in 3 Phoenix, crossed his boundaries once."})
        self.assertIn("proposed", res)
        res = tb.run("memory_propose", {"about": "pet", "text": "Mochi: his cat, orange, hates the vacuum."})
        self.assertIn("proposed", res)
        self.assertIn("error", tb.run("memory_propose", {"about": "nonsense", "text": "x"}))
        items = {p["text"][:4]: p for p in self.props.list()}
        self.assertEqual([(p["about"], p["file"], p["who"]) for p in items.values()],
                         [("person", "people", "Adam"), ("pet", "people", "Mochi")])     # a pet's name is taken from "Name:"
        self.assertEqual(self.props.add("user", "Likes ramen")["about"], "him")           # the old file-only call still works
        for p in list(items.values()):
            self.assertEqual(self.client.post(f"/memory/proposals/{p['id']}/accept", headers=h).status_code, 200)
        self.assertEqual(len(self.client.get("/memory/people", headers=h).json()["entries"]), 2)

    def test_a_new_detail_about_a_known_person_joins_their_card(self):
        h = self.headers()
        self.deps.store.apply([{"file": "people", "action": "add", "text": "Adam: classmate in 3 Phoenix."}])
        a = self.props.add(about="person", who="Adam", text="Adam: sits next to him in maths.")
        self.assertEqual(self.client.post(f"/memory/proposals/{a['id']}/accept", headers=h).status_code, 200)
        self.assertEqual(self.client.get("/memory/people", headers=h).json()["entries"],
                         ["Adam: classmate in 3 Phoenix. Sits next to him in maths."])

    def test_archive_lists_what_left_memory_and_restore_puts_it_back(self):
        h = self.headers()
        self.deps.store.apply([{"file": "user", "action": "add", "text": "Haziq plays Valorant on Fridays."}])
        self.deps.store.apply([{"file": "user", "action": "replace", "match": "valorant", "text": "Haziq switched to Battlefield 6."}])
        items = self.client.get("/memory/archive", headers=h).json()["items"]
        self.assertEqual([(i["file"], i["text"], i["why"]) for i in items], [("user", "Haziq plays Valorant on Fridays.", "replace")])
        r = self.client.post(f"/memory/archive/user/{items[0]['n']}/restore", headers=h)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIn("Haziq plays Valorant on Fridays.", self.client.get("/memory/user", headers=h).json()["entries"])
        self.assertEqual(self.client.get("/memory/archive", headers=h).json()["items"], [])
        self.assertEqual(self.client.post(f"/memory/archive/user/{items[0]['n']}/restore", headers=h).status_code, 409)
        self.assertEqual(self.client.post("/memory/archive/nope/0/restore", headers=h).status_code, 409)
