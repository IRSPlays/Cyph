"""A look at the PC's screen, for the minimized Cyph: when what you say is about what is on your screen, one screenshot goes
along with it so he can see what you mean.

Nothing is stored: the picture exists in memory, goes out with that one message and is dropped. It is never taken for a
message that does not point at the screen, and never while the window in front looks like a password manager or a bank.

Also runnable, so the desktop app can ask for it without a new dependency:
    python -I -m cyph.screen          (the message on stdin; prints {"data": base64 jpeg} or {} when no picture should go)
"""
from __future__ import annotations

import base64
import io
import json
import re
import sys

# "Is this about what I am looking at?" A screen word, or a pointing word with something to do to it. Plain chat with a
# "this" or "that" in it ("that's cool") does not count.
_THING = (r"page|code|error|bug|file|image|picture|photo|video|email|mail|message|msg|document|doc|site|website|app|game|level|"
          r"problem|question|slide|slides|line|function|text|paragraph|sentence|word|thing|one|table|chart|graph|form|window|tab|"
          r"menu|button|screen|log|output|result|warning|popup|pop-up|dialog|notification|chat|post|comment|tweet|article|PDF|sheet")
ASKS_SCREEN = re.compile(
    r"\b(my screen|the screen|this screen|on screen|on my pc|on my computer|on my monitor|my monitor|my display|"
    rf"(this|that|these|those|the) ({_THING})s?\b|"
    r"what('?s| is| are| does| do)? (this|that|it|these|those) (say|mean|do|show|says|means|is)|"
    r"(read|translate|summari[sz]e|explain|fix|solve|check|debug|proofread|rewrite|reply to|answer|review|look at|"
    r"look over|help me with|figure out|understand) (this|that|it|these|those)\b|"
    r"why (is|does|did|isn'?t|doesn'?t|won'?t) (this|that|it)\b|"
    r"what am i (looking|seeing)|what do you see|can you see|do you see|see what i|look(ing)? at (this|that|here)|"
    r"what('?s| is) (wrong|happening|going on) (here|with this|with that)|any idea (what|why).{0,20}(this|that|here))", re.I)

# The window in front looks like somewhere a picture of the screen must never be taken.
PRIVATE_TITLE = re.compile(
    r"password|passcode|1password|bitwarden|keepass|lastpass|dashlane|authenticator|\bbank\b|banking|paypal|paynow|"
    r"\bdbs\b|\bocbc\b|\buob\b|credit card|card number|\bcvv\b|\bsingpass\b|sign in|log in|login|private browsing|incognito", re.I)


def wants_screen(text: str) -> bool:
    return bool(ASKS_SCREEN.search(text or ""))


def front_title() -> str:
    """Title of the window in front ("" when it cannot be told)."""
    try:
        import ctypes
        u = ctypes.windll.user32
        h = u.GetForegroundWindow()
        n = u.GetWindowTextLengthW(h)
        buf = ctypes.create_unicode_buffer(n + 1)
        u.GetWindowTextW(h, buf, n + 1)
        return buf.value
    except Exception:
        return ""


def private_now() -> bool:
    return bool(PRIVATE_TITLE.search(front_title()))


def cyph_rects() -> list[tuple[int, int, int, int]]:
    """Where Cyph's own windows (the app and the minimized widget, both titled "Cyph") are on the screen."""
    out: list[tuple[int, int, int, int]] = []
    try:
        import ctypes
        from ctypes import wintypes
        u = ctypes.windll.user32
        u.SetProcessDPIAware()

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def each(h, _):
            if u.IsWindowVisible(h) and not u.IsIconic(h):
                n = u.GetWindowTextLengthW(h)
                if n == 4:
                    buf = ctypes.create_unicode_buffer(n + 1)
                    u.GetWindowTextW(h, buf, n + 1)
                    r = wintypes.RECT()
                    if buf.value == "Cyph" and u.GetWindowRect(h, ctypes.byref(r)):
                        out.append((r.left, r.top, r.right, r.bottom))
            return True
        u.EnumWindows(each, 0)
    except Exception:
        pass
    return out


def grab_jpeg(max_w: int = 1280, quality: int = 70, hide_cyph: bool = False) -> bytes | None:
    """One picture of the main screen, scaled down. None if it cannot be taken. `hide_cyph`: Cyph's own windows are painted
    over, so he never reads his own words back off the screen."""
    try:
        from PIL import Image, ImageDraw, ImageGrab
        im = ImageGrab.grab().convert("RGB")
        if hide_cyph:
            d = ImageDraw.Draw(im)
            for r in cyph_rects():
                # only the small floating widget: the big app window is either behind what he works in (not on the picture) or in
                # front (then no picture is taken at all)
                if (r[2] - r[0]) * (r[3] - r[1]) < 0.3 * im.width * im.height:
                    d.rectangle(r, fill=(24, 24, 24))
        if im.width > max_w:
            im = im.resize((max_w, round(im.height * max_w / im.width)), Image.LANCZOS)
        out = io.BytesIO()
        im.save(out, "JPEG", quality=quality)
        return out.getvalue()
    except Exception:
        return None


def look_for(text: str) -> list | None:
    """The attachment list for a message ([{"mime", "data"}] as /chat takes it), or None when no picture should go."""
    if not wants_screen(text) or private_now():
        return None
    data = grab_jpeg()
    return [{"mime": "image/jpeg", "data": base64.b64encode(data).decode()}] if data else None


def main() -> int:
    got = look_for(sys.stdin.read(4000))
    print(json.dumps({"data": got[0]["data"]} if got else {}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
