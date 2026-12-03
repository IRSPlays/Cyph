"""The screenshot for the minimized Cyph: only when what is said points at the screen, never for a private window."""
import sys
import unittest
from unittest import mock

from cyph import screen


class TestScreen(unittest.TestCase):
    def test_what_points_at_the_screen(self):
        for t in ("what does this error mean", "can you read this", "why is it not working? look at this", "what's on my screen",
                  "translate this page", "fix this code", "help me with this", "do you see that", "summarise this email"):
            self.assertTrue(screen.wants_screen(t), t)

    def test_chat_does_not(self):
        for t in ("that's cool", "hi cyph", "how are you", "tell me a joke", "what time is it", "i want to make a push to talk system",
                  "remind me tomorrow", "good night", "do you remember my gym day"):
            self.assertFalse(screen.wants_screen(t), t)

    def test_no_picture_for_chat_or_for_a_private_window(self):
        with mock.patch.object(screen, "grab_jpeg", return_value=b"jpg") as grab, mock.patch.object(screen, "front_title", return_value="Notes"):
            self.assertIsNone(screen.look_for("hello there"))
            grab.assert_not_called()
            got = screen.look_for("what does this error mean")
            self.assertEqual(got[0]["mime"], "image/jpeg")
        with mock.patch.object(screen, "grab_jpeg", return_value=b"jpg") as grab, \
                mock.patch.object(screen, "front_title", return_value="Bitwarden - Vault"):
            self.assertIsNone(screen.look_for("what does this error mean"))
            grab.assert_not_called()


if __name__ == "__main__":
    unittest.main()
