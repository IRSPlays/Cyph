"""Maths in a reply is LaTeX for the screen; a voice has to say it in words."""
import pytest

from cyph.core.prompts import app_system_prompt, pc_system_prompt
from cyph.core.speech import speakable
from cyph.maths_words import say_maths


def test_maths_is_said_in_words():
    assert say_maths(r"So $\sin 270^\circ = -1$.") == "So sine 270 degrees equals minus 1."
    assert say_maths(r"It is $\dfrac{3}{4}$ and $\frac{x+1}{2}$.") == "It is 3 over 4 and x plus 1 over 2."
    assert say_maths(r"$$x^2 - 5x + 6 = 0$$") == "x squared minus 5x plus 6 equals 0"
    assert say_maths(r"\(\sqrt{16} \times 2^{3}\)") == "the square root of 16 times 2 to the power 3"
    assert say_maths(r"$\ce{H2SO4}$ and $v_1 \le 3.5\,\text{m/s}$") == "H2SO4 and v 1 is at most 3.5 m/s"


def test_money_and_plain_words_are_left_alone():
    assert say_maths("It costs $5 and $10 today") == "It costs $5 and $10 today"
    assert say_maths("no maths here") == "no maths here"


def test_a_broken_formula_never_speaks_its_code():
    out = say_maths(r"Try $\mathbf{\frac{a}$ then")
    assert "\\" not in out and "{" not in out and "$" not in out


def test_the_phone_voice_uses_it():
    assert speakable(r"[happy] It is $x_1 * 2$, so $y^2 = 4$.") == "It is x 1 times 2, so y squared equals 4."


def test_both_voices_use_it():
    pytest.importorskip("expressions")                     # the PC voice needs the robot's face code
    from cyph.voice_agent import speakable as pc
    for f in (speakable, pc):
        assert f(r"[happy] It is $x_1 * 2$, so $y^2 = 4$.") == "It is x 1 times 2, so y squared equals 4."


def test_both_chat_prompts_ask_for_latex():
    for p in (app_system_prompt(), pc_system_prompt()):
        assert "$...$" in p and "\\ce{" in p
    assert "Never just hand him" not in app_system_prompt(mode="study")      # check his working, then one next step
    assert "full working whenever he asks" in app_system_prompt(mode="study")
