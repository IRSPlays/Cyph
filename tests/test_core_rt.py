"""The server's side of Realtime Mode: which `rt` commands the apps may send and which `rt` state it passes on."""
import unittest

from cyph.core.arm import Rejected, _clean_voice, check_command


class RtCommand(unittest.TestCase):
    def test_on_screen_and_muted(self):
        self.assertEqual(check_command({"cmd": "rt", "on": True}), {"cmd": "rt", "on": True})
        self.assertEqual(check_command({"cmd": "rt", "screen": False, "muted": True, "extra": 1}), {"cmd": "rt", "screen": False, "muted": True})

    def test_needs_something_and_booleans(self):
        for bad in ({"cmd": "rt"}, {"cmd": "rt", "on": "yes"}, {"cmd": "rt", "screen": 1}):
            with self.assertRaises(Rejected):
                check_command(bad)


class RtState(unittest.TestCase):
    def test_passes_a_clean_state_and_bounds_it(self):
        v = _clean_voice({"state": "idle", "rt": {"phase": "live", "screen": True, "muted": False, "who": "him", "text": "x" * 900,
                                                  "since": 1700000000.123, "ended": "e" * 400, "junk": 1}})
        r = v["rt"]
        self.assertEqual((r["phase"], r["screen"], r["muted"], r["who"]), ("live", True, False, "him"))
        self.assertEqual(len(r["text"]), 400)
        self.assertEqual(len(r["ended"]), 160)
        self.assertNotIn("junk", r)

    def test_drops_an_unknown_phase_and_fixes_a_bad_speaker(self):
        self.assertNotIn("rt", _clean_voice({"rt": {"phase": "hacked"}}))
        self.assertEqual(_clean_voice({"rt": {"phase": "off", "who": "root"}})["rt"]["who"], "quiet")


class PhoneSession(unittest.TestCase):
    def test_remote_only_with_on(self):
        self.assertEqual(check_command({"cmd": "rt", "on": True, "remote": True}), {"cmd": "rt", "on": True, "remote": True})
        self.assertEqual(check_command({"cmd": "rt", "muted": True, "remote": True}), {"cmd": "rt", "muted": True})
        self.assertEqual(check_command({"cmd": "rt", "on": True, "remote": "yes"}), {"cmd": "rt", "on": True})

    def test_remote_flag_is_passed_on(self):
        self.assertTrue(_clean_voice({"rt": {"phase": "live", "remote": True}})["rt"]["remote"])
        self.assertFalse(_clean_voice({"rt": {"phase": "live"}})["rt"]["remote"])

    def test_audio_goes_both_ways_and_one_phone_at_a_time(self):
        import asyncio
        from cyph.core.arm import ArmBridge

        async def go():
            br = ArmBridge()
            agent, phone, phone2 = asyncio.Queue(), asyncio.Queue(), asyncio.Queue()
            br.attach("pc", agent)
            br.attach_live(phone)
            self.assertTrue(br.send_audio(b"\x00\x01"))
            br.put_live(b"\x02\x03")
            await asyncio.sleep(0.05)
            self.assertEqual(agent.get_nowait(), b"\x01\x00\x01")
            self.assertEqual(phone.get_nowait(), b"\x02\x03")
            br.attach_live(phone2)
            self.assertIsNone(phone.get_nowait())                 # the older phone is told to close
            self.assertFalse(br.live_taken(phone))
            br.detach_live(phone2)
            br.put_live(b"x")                                      # nobody listening: dropped, no error
            br.detach(agent)
            self.assertFalse(br.send_audio(b"\x00\x00"))
        asyncio.run(go())


if __name__ == "__main__":
    unittest.main()
