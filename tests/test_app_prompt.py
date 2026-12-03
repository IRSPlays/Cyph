"""The app's system prompt: short for small talk, long and personal for deep talk (it was fixed at two to four sentences)."""
import unittest

from cyph.core.prompts import app_system_prompt


class TestAppPrompt(unittest.TestCase):
    def setUp(self):
        self.p = app_system_prompt("- Haziq builds a robot arm.")

    def test_no_fixed_two_to_four_sentence_cap(self):
        self.assertNotIn("two to four short sentences unless", self.p)

    def test_deep_talk_gets_paragraphs_and_the_spoken_rule_is_overridden(self):
        self.assertIn("ignore the \"short spoken sentences\" rule", self.p)
        self.assertIn("three to six paragraphs", self.p)

    def test_small_talk_stays_short_and_the_rest_is_kept(self):
        self.assertIn("two to four short sentences", self.p)
        self.assertIn("mood tag", self.p)
        self.assertIn("Haziq builds a robot arm", self.p)
        self.assertIn("no markdown, no lists", self.p)

    def test_emoji_are_rare_and_text_emotes_are_preferred_for_both_models(self):
        from cyph.core.prompts import pc_system_prompt
        for prompt in (self.p, pc_system_prompt("")):
            self.assertIn("at most one in a whole reply", prompt)
            self.assertIn(":3 ^w^", prompt)


if __name__ == "__main__":
    unittest.main()
