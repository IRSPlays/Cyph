import tempfile
import unittest
from pathlib import Path

from cyph.core.dissect import balanced, first_break, ordinal, step_ok
from cyph.core.study import StudyStore


class TestChecks(unittest.TestCase):
    def test_a_sign_slip_in_factorising_is_the_break(self):
        self.assertIs(step_ok("x^2 - 5x + 6 = 0", "(x-2)(x-3) = 0"), True)
        self.assertIs(step_ok("x^2 - 5x + 6 = 0", "(x+2)(x+3) = 0"), False)
        self.assertEqual(first_break(["x^2 - 5x + 6 = 0", "(x+2)(x+3) = 0", "x = -2 or x = -3"]), 2)

    def test_dividing_through_keeps_the_equation(self):
        self.assertIs(step_ok("6t^2 - 18t + 12 = 0", "t^2 - 3t + 2 = 0"), True)
        self.assertIs(step_ok("6t^2 - 18t + 12 = 0", "t^2 - 3t - 2 = 0"), False)

    def test_extra_roots_are_not_proof_of_a_slip(self):
        self.assertIsNone(step_ok("x = 2", "x^2 = 4"))          # squaring adds -2: superset
        self.assertIs(step_ok("x^2 = 4", "x = 2"), False)        # lost -2

    def test_untrusted_or_heavy_text_is_not_judged(self):
        for bad in ("__import__('os')", "exec(1)", "x^9 - 1 = 0", "so the answer is", "a" * 81):
            self.assertIsNone(step_ok("x = 1", bad))
        self.assertIsNone(first_break(["moles of Mg = 4.8/24", "= 0.2 mol"]))

    def test_only_real_roots_count(self):
        self.assertIs(step_ok("x^4 - 1 = 0", "x = 1 or x = -1"), True)      # the complex roots are not his to find

    def test_rounding_to_the_written_places_is_not_a_slip(self):
        self.assertIs(step_ok("3x = 1", "x = 0.33"), True)
        self.assertIs(step_ok("1/3", "0.333"), True)
        self.assertIs(step_ok("1/3", "0.34"), False)

    def test_atom_balance(self):
        self.assertIs(balanced("Mg + 2HCl -> MgCl2 + H2"), True)
        self.assertIs(balanced("Mg + HCl → MgCl2 + H2"), False)
        self.assertIs(balanced("Ca(OH)2 (aq) + 2HCl (aq) -> CaCl2 (aq) + 2H2O (l)"), True)
        self.assertIsNone(balanced("x = 2"))

    def test_ordinals(self):
        self.assertEqual([ordinal(n) for n in (1, 2, 3, 4, 11, 12, 13, 21, 22)], ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"])

    def test_new_tables_exist(self):
        with tempfile.TemporaryDirectory() as d:
            st = StudyStore(Path(d))
            names = {r[0] for r in st.db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            st.close()
        self.assertTrue({"mistakes", "patterns", "drills", "mistake_lessons"} <= names)


if __name__ == "__main__":
    unittest.main()
