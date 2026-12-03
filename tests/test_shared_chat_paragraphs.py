"""A long answer keeps its paragraphs in the saved chat. The apps redraw from this copy 1.5 s after every reply, so
collapsing the newlines turned every long reply back into one block."""
import tempfile
import unittest
from pathlib import Path

from cyph.bridge import SharedChat


class TestParagraphs(unittest.TestCase):
    def setUp(self):
        self.chat = SharedChat(Path(tempfile.mkdtemp()) / "chat.json")

    def text(self):
        return self.chat.history()[-1]["text"]

    def test_paragraph_breaks_survive(self):
        self.chat.append("assistant", "[smug] one.\n\ntwo   has  spaces.\n\n\n\nthree.")
        self.assertEqual(self.text(), "[smug] one.\n\ntwo has spaces.\n\nthree.")

    def test_single_line_text_is_tidied_as_before(self):
        self.chat.append("user", "  hello    there \t friend ")
        self.assertEqual(self.text(), "hello there friend")

    def test_empty_is_still_ignored(self):
        self.chat.append("user", " \n\n ")
        self.assertEqual(self.chat.history(), [])


if __name__ == "__main__":
    unittest.main()
