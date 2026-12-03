"""The memory_lookup tool: listed only when a memory index is given, returns entries, errors as data."""
import tempfile
from pathlib import Path

from cyph.core.planner import Planner
from cyph.core.toolbox import ToolBox


class FakeIndex:
    def __init__(self):
        self.asked = []

    def search(self, query, k=12):
        self.asked.append(query)
        return [("user", "Haziq plays Valorant, rank Radiant."), ("people", "Adam: classmate in 3 Phoenix.")]


def names(tb):
    return [t["function"]["name"] for t in tb.tools()]


def make(memory=None):
    tmp = tempfile.TemporaryDirectory()
    return tmp, ToolBox(Planner(Path(tmp.name) / "schedule.json"), memory=memory)


def test_memory_lookup_only_listed_with_memory():
    tmp, plain = make()
    tmp2, with_mem = make(FakeIndex())
    try:
        assert "memory_lookup" not in names(plain)
        assert "memory_lookup" in names(with_mem)
    finally:
        tmp.cleanup()
        tmp2.cleanup()


def test_memory_lookup_returns_entries():
    tmp, tb = make(FakeIndex())
    try:
        res = tb.run("memory_lookup", {"query": "rank"})
        assert res["matches"][0] == {"file": "user", "text": "Haziq plays Valorant, rank Radiant."}
        assert res["summary"] == "2 found"
    finally:
        tmp.cleanup()


def test_memory_lookup_empty_query_is_an_error_dict():
    idx = FakeIndex()
    tmp, tb = make(idx)
    try:
        res = tb.run("memory_lookup", {"query": "   "})
        assert "error" in res and idx.asked == []
    finally:
        tmp.cleanup()


def test_describe_memory_lookup():
    tmp, tb = make(FakeIndex())
    try:
        res = tb.run("memory_lookup", {"query": "rank"})
        assert tb.describe("memory_lookup", {"query": "rank"}, res).startswith("memory_lookup:")
    finally:
        tmp.cleanup()
