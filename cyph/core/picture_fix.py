"""Picture check (his call, 19 Dec 2026): a card's picture is ONLY a visualization. Each picture card is cut again from its
page to just the one drawing, graph or apparatus it is about, with every word that gives the answer away wiped; a decorative
photo is offered for the bin; a card whose answer was only a label gets a new front and back. Nothing changes on a card until
he taps Use new / Keep old / Bin / Try again on the Picture check screen.

How the drawing is found: code finds every drawing on the page (edges, not colour, so flat panels are not drawings; long
straight frame and rule lines dropped so they do not glue drawings together; text from a text reader taken out) and numbers
them on the page; the model only picks numbers. Model-guessed coordinates came out different on every run."""
from __future__ import annotations

import io
import json
import logging
import re
import threading
from collections import deque

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from .flow_import import for_model, source_page_image
from .study import StudyError, generate_fast, new_id, now_iso, parse_json, sysfor

log = logging.getLogger(__name__)

TRIES = 3
SCHEMA = ("CREATE TABLE IF NOT EXISTS picture_fixes(id TEXT PRIMARY KEY, card_id TEXT, image_id TEXT, verdict TEXT, front TEXT, "
          "back TEXT, why TEXT, problems TEXT, rewrote INTEGER DEFAULT 0, status TEXT, created TEXT)")

PICK = """Picture 1 is page {page} of "{title}", with every drawing, graph, photo or diagram on it boxed in red and numbered. Picture 2 is the picture this flashcard shows now.

FLASHCARD
Front: {front}
Back: {back}

A card's picture is ONLY a visualization: the one drawing, graph, diagram, apparatus or photo the question is about. Reply with JSON only:
{{"verdict": "keep" or "bin", "why": one short line, "parts": [numbers], "front": "..."}}
- verdict "bin" ONLY when the picture is a decorative photo that teaches nothing (a sprinter, a drone, a speedometer, "what does the photo show?"). Never bin a diagram, graph or apparatus, even if its labels give the answer away or the question cannot be answered without them: that is fixed later.
- parts: the numbered boxes that together make up that one visual (a graph may be split into its axes, line and markers; an apparatus into its photo insets; pick every piece of it). Never pick boxes that belong to a different graph or diagram, or handwritten working and notes.
- front: the question rewritten to stand alone, same meaning: no "on page N", "Scenario 3", "Question 2"; say "the diagram" or "the graph"."""
WIPE = """This picture will go on a flashcard. Each piece of text in it has a red number.
Front: {front}
Back: {back}

TEXT PIECES:
{pieces}

The picture must be the drawing only. Wipe EVERY piece of text except the ones needed to read the drawing: axis titles, axis numbers, scale numbers, point letters (A, B, O, R, S) and values the front itself states. Wipe labels, names of parts, "used to ..." text, notes, captions, results, worked lines, bullet text, headings and bits of other figures. Handwritten notes count too. Reply with JSON only: {{"wipe": [numbers]}}."""
CHECK = """This picture will be shown on a flashcard.
Front: {front}
Back: {back}
Reply with JSON only: {{"ok": true or false, "answerable": true or false, "problems": ["..."]}}.
ok only if ALL are true: (1) no words in the picture give away or state the back's answer; (2) the visual the question is about is complete, nothing important cut off; (3) nothing else from the page is in it (other graphs, headings, bullet notes, tables). Blank patches where text was removed are fine.
answerable: can someone who knows the topic answer the front from the front text plus this picture?"""
REWRITE = """This picture goes on a flashcard. Labels that gave the answer were wiped on purpose, so the old question no longer works.
Old front: {front}
Old back: {back}
Text that was wiped from the picture: {wiped}
Write a NEW front and back: a question this picture can teach (e.g. which arrow is which force, what happens next, what a part does, what the resultant is), answered on the back. Any number in the new front or back must appear in the old front, old back or wiped text; never invent values. Never put the answer in the front. Refer to "the diagram" or "the graph", never a page. If no honest card is possible, reply {{"front": null, "back": null}}. Reply with JSON only: {{"front": "...", "back": "..."}}"""


# -- finding drawings ------------------------------------------------------------------------------------------------

def _edges(a: np.ndarray) -> np.ndarray:
    """Ink as edges, not colour: a flat coloured panel or bar is not a drawing; lines, shapes and photos are."""
    g = a.astype(np.int16)
    e = np.zeros(a.shape[:2], bool)
    e[:, 1:] |= np.abs(np.diff(g, axis=1)).max(2) > 45
    e[1:, :] |= np.abs(np.diff(g, axis=0)).max(2) > 45
    return e


def _long_runs(m: np.ndarray, length: int) -> np.ndarray:
    out = np.zeros_like(m)
    for y in np.where(m.sum(1) >= length)[0]:
        d = np.diff(np.concatenate(([0], m[y].astype(np.int8), [0])))
        for a0, a1 in zip(np.where(d == 1)[0], np.where(d == -1)[0]):
            if a1 - a0 >= length:
                out[y, a0:a1] = True
    return out


def _drop_lines(ink: np.ndarray, w: int, h: int) -> np.ndarray:
    """Long thin straight lines are frames, rules and table borders: dropped so they do not join drawings together."""
    return ink & ~_long_runs(ink, int(w * 0.22)) & ~_long_runs(ink.T, int(h * 0.22)).T


def _ink(a: np.ndarray, texts: list[dict]) -> np.ndarray:
    ink = _edges(a)
    for t in texts:
        x0, y0, x1, y1 = t["box"]
        ink[max(0, y0 - 2):y1 + 3, max(0, x0 - 2):x1 + 3] = False
    return _drop_lines(ink, a.shape[1], a.shape[0])


def find_drawings(page: Image.Image, texts: list[dict]) -> list[tuple]:
    """Every drawing on the page as a pixel box (x0, y0, x1, y1), text and frames left out."""
    a = np.asarray(page.convert("RGB"))
    h, w = a.shape[:2]
    ink = _ink(a, texts)
    k = max(1, round(max(w, h) / 300))
    small = np.asarray(Image.fromarray((ink * 255).astype(np.uint8)).resize((max(1, w // k), max(1, h // k)), Image.BOX)) > 10
    rad = max(1, round(min(small.shape) * 0.012))
    grown = np.asarray(Image.fromarray((small * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(2 * rad + 1))) > 0
    H, W = grown.shape
    seen = np.zeros((H, W), bool)
    found, side = [], min(w, h) * 0.03
    for y, x in zip(*np.where(grown)):
        if seen[y, x]:
            continue
        seen[y, x] = True
        q, y0, y1, x0, x1, n = deque([(y, x)]), y, y, x, x, 0
        while q:
            cy, cx = q.popleft()
            n += small[cy, cx]
            y0, y1, x0, x1 = min(y0, cy), max(y1, cy), min(x0, cx), max(x1, cx)
            for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
                if 0 <= ny < H and 0 <= nx < W and grown[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    q.append((ny, nx))
        box = (x0 * k, y0 * k, min(w, (x1 + 1) * k), min(h, (y1 + 1) * k))
        if box[2] - box[0] > side and box[3] - box[1] > side and n > 30:
            found.append(box)
    return found


def _font(size: int):
    for name in ("arialbd.ttf", "DejaVuSans-Bold.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def numbered(page: Image.Image, boxes: list[tuple]) -> Image.Image:
    im = page.convert("RGB").copy()
    d, f = ImageDraw.Draw(im), _font(26)
    for i, b in enumerate(boxes, 1):
        d.rectangle(b, outline=(230, 0, 0), width=4)
        d.rectangle((b[0], b[1], b[0] + 38, b[1] + 32), fill=(230, 0, 0))
        d.text((b[0] + 4, b[1] + 2), str(i), fill="white", font=f)
    return im


def region_for(page_size, drawings: list[tuple], parts: list[int], texts: list[dict]) -> tuple:
    """The box round the picked drawings, grown to take in the text that hugs them (axis titles, labels) so each piece can be
    kept or wiped, but never text that sits on a drawing that was not picked."""
    w, h = page_size
    picked = [drawings[p - 1] for p in parts]
    others = [b for i, b in enumerate(drawings, 1) if i not in parts]
    u = [min(b[0] for b in picked), min(b[1] for b in picked), max(b[2] for b in picked), max(b[3] for b in picked)]
    m = round(min(w, h) * 0.03)
    for t in texts:
        b = t["box"]
        cx, cy = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        if any(o[0] <= cx <= o[2] and o[1] <= cy <= o[3] for o in others):
            continue
        if u[0] - m < cx < u[2] + m and u[1] - m < cy < u[3] + m:
            u = [min(u[0], b[0]), min(u[1], b[1]), max(u[2], b[2]), max(u[3], b[3])]
    pad = round(min(w, h) * 0.01)
    return (max(0, u[0] - pad), max(0, u[1] - pad), min(w, u[2] + pad), min(h, u[3] + pad))


def _paper(a: np.ndarray) -> tuple:
    s = a.astype(int).sum(2).ravel()
    return tuple(int(v) for v in np.median(a.reshape(-1, 3)[s >= np.percentile(s, 60)], axis=0))


def cut_out(page: Image.Image, region: tuple, wipe: set[int], texts: list[dict]) -> Image.Image:
    """The region, with the chosen text pieces (and any piece only half inside) painted over in the colour around them,
    then trimmed to what is left."""
    page = page.convert("RGB")
    w, h = page.size
    x0, y0, x1, y1 = region
    paper = _paper(np.asarray(page.crop(region)))
    im = page.copy()
    d = ImageDraw.Draw(im)
    for i, t in enumerate(texts):
        b = t["box"]
        inside = max(0, min(b[2], x1) - max(b[0], x0)) * max(0, min(b[3], y1) - max(b[1], y0)) / max(1, (b[2] - b[0]) * (b[3] - b[1]))
        if i in wipe or 0 < inside < 0.9:
            q = (max(0, b[0] - 4), max(0, b[1] - 3), min(w - 1, b[2] + 4), min(h - 1, b[3] + 3))
            ring = np.concatenate([
                np.asarray(page.crop((max(0, q[0] - 6), max(0, q[1] - 6), min(w, q[2] + 6), max(q[1], 1)))).reshape(-1, 3),
                np.asarray(page.crop((max(0, q[0] - 6), min(q[3], h - 1), min(w, q[2] + 6), min(h, q[3] + 6)))).reshape(-1, 3)])
            d.rectangle(q, fill=tuple(int(v) for v in np.median(ring, 0)) if len(ring) else paper)
    crop = im.crop(region)
    left = _drop_lines(_edges(np.asarray(crop)), crop.size[0] * 3, crop.size[1] * 3)
    ys, xs = np.where(left)
    if len(xs):
        m = 12
        crop = crop.crop((max(0, xs.min() - m), max(0, ys.min() - m), min(crop.size[0], xs.max() + m), min(crop.size[1], ys.max() + m)))
    return crop


# -- the text reader --------------------------------------------------------------------------------------------------

_reader = None


def read_text(page: Image.Image) -> list[dict]:
    """Every line of text on the page with its pixel box, from a local text reader (RapidOCR)."""
    global _reader
    if _reader is None:
        try:
            from rapidocr_onnxruntime import RapidOCR
        except ImportError as e:
            raise StudyError("the text reader for picture check is not installed", 503) from e
        _reader = RapidOCR(box_thresh=0.35, text_score=0.3)
    got, _ = _reader(np.asarray(page.convert("RGB")))
    out = []
    for pts, txt, _score in got or []:
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        out.append({"box": (int(min(xs)), int(min(ys)), int(max(xs)), int(max(ys))), "text": str(txt)})
    return out


# -- proposals ------------------------------------------------------------------------------------------------------

NUM = re.compile(r"\d+(?:\.\d+)?")


def _honest(new: str, allowed: str) -> bool:
    """Every number in the new card was already in the old card or the wiped words."""
    have = set(NUM.findall(allowed))
    return all(n in have for n in NUM.findall(new))


def _jpg(im: Image.Image) -> bytes:
    b = io.BytesIO()
    im.convert("RGB").save(b, "JPEG", quality=85)
    return for_model(b.getvalue())


def _png(im: Image.Image) -> bytes:
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


class PictureFixer:
    def __init__(self, svc, ocr=None):
        self.svc, self.st = svc, svc.store
        self.ocr = ocr or read_text
        self.st.run(SCHEMA)
        self._lock = threading.Lock()
        self.running = False
        self.made = 0

    # the model
    def _ask(self, effort, subject, prompt, pics):
        return parse_json(generate_fast(self.svc.ai, effort, sysfor(subject), prompt, [{"mime": "image/jpeg", "data": _jpg(p)} for p in pics]))

    def _cards(self) -> list[dict]:
        """Picture cards cut from a lesson page (pictures he added himself have other names and are left alone)."""
        return self.st.q("SELECT c.id FROM cards c JOIN files f ON f.id=c.image_id WHERE c.source_id IS NOT NULL AND c.state<>'suspended' "
                         "AND f.name LIKE 'card-p%' AND c.id NOT IN (SELECT card_id FROM picture_fixes) ORDER BY c.rowid")

    def propose(self, card_id: str) -> dict:
        c = self.st.card(card_id)
        meta = self.st.one("SELECT name FROM files WHERE id=?", (c["image_id"],)) if c["image_id"] else None
        if not meta or not c.get("source_id") or not meta["name"].startswith("card-p"):
            raise StudyError("this card's picture was not cut from a lesson page")
        page_no = int(meta["name"].rsplit("-p", 1)[1].split(".")[0])
        page = Image.open(io.BytesIO(source_page_image(self.st, c["source_id"], page_no))).convert("RGB")
        old = Image.open(io.BytesIO(self.st.get_file(c["image_id"])[1])).convert("RGB")
        subj = (self.st.one("SELECT name FROM subjects WHERE id=?", (c["subject_id"],)) or {}).get("name", "")
        src = self.st.one("SELECT title FROM sources WHERE id=?", (c["source_id"],)) or {}
        texts = self.ocr(page)
        drawings = find_drawings(page, texts)
        board = numbered(page, drawings)
        prompt = PICK.format(page=page_no, title=src.get("title", ""), front=c["front"], back=c["back"])
        best = None
        for _ in range(TRIES):
            got = self._ask("medium", subj, prompt, [board, old])
            if not isinstance(got, dict):
                continue
            if got.get("verdict") == "bin":
                best = {"verdict": "bin", "why": str(got.get("why") or ""), "pic": None, "front": c["front"], "back": c["back"], "problems": [], "rewrote": False}
                break
            try:
                parts = sorted({int(p) for p in got.get("parts") or [] if 1 <= int(p) <= len(drawings)})
            except (TypeError, ValueError):
                parts = []
            if not parts:
                continue
            tried = self._try(c, subj, page, texts, drawings, parts, str(got.get("front") or "").strip() or c["front"])
            tried["why"] = str(got.get("why") or "")
            if best is None or len(tried["problems"]) < len(best["problems"]):
                best = tried
            if not tried["problems"]:
                break
            prompt += ("\n\nYOUR LAST ANSWER: " + json.dumps(got) + "\nTHE PICTURE IT MADE HAD THESE PROBLEMS: " + "; ".join(tried["problems"]) +
                       "\nPick the parts again and reply with the whole JSON.")
        if best is None:
            raise StudyError("Cyph could not find the drawing on that page")
        fid = self.st.put_file(f"fix-p{page_no}.png", "image/png", _png(best["pic"])) if best["pic"] is not None else None
        pid = new_id("x")
        self.st.run("DELETE FROM picture_fixes WHERE card_id=? AND status='waiting'", (card_id,))
        self.st.run("INSERT INTO picture_fixes VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                    (pid, card_id, fid, best["verdict"], best["front"], best["back"], best["why"], json.dumps(best["problems"]),
                     int(best["rewrote"]), "waiting", now_iso()))
        return self._one(pid)

    def _try(self, c, subj, page, texts, drawings, parts, front) -> dict:
        region = region_for(page.size, drawings, parts, texts)
        inner = [(i, t) for i, t in enumerate(texts)
                 if t["box"][0] >= region[0] - 2 and t["box"][1] >= region[1] - 2 and t["box"][2] <= region[2] + 2 and t["box"][3] <= region[3] + 2]
        wipe: list[int] = []
        if inner:
            tagged = page.crop(region).copy()
            d, f = ImageDraw.Draw(tagged), _font(18)
            for i, t in inner:
                b = t["box"]
                bb = (b[0] - region[0], b[1] - region[1], b[2] - region[0], b[3] - region[1])
                d.rectangle(bb, outline="red", width=2)
                d.text((bb[0], max(0, bb[1] - 18)), str(i), fill="red", font=f)
            got = self._ask("low", subj, WIPE.format(front=front, back=c["back"], pieces="\n".join(f"{i}: {t['text']}" for i, t in inner)), [tagged])
            try:
                wipe = [int(x) for x in (got.get("wipe") or [])] if isinstance(got, dict) else []
            except (TypeError, ValueError):
                wipe = []
        pic = cut_out(page, region, set(wipe), texts)
        back, rewrote = c["back"], False
        chk = self._ask("low", subj, CHECK.format(front=front, back=back), [pic])
        chk = chk if isinstance(chk, dict) else {"ok": False, "answerable": True, "problems": ["Cyph could not check this picture"]}
        if chk.get("answerable") is False:
            wiped = [texts[i]["text"] for i in wipe if 0 <= i < len(texts)]
            rw = self._ask("medium", subj, REWRITE.format(front=front, back=back, wiped=json.dumps(wiped, ensure_ascii=False)), [pic])
            nf, nb = (str(rw.get("front") or "").strip(), str(rw.get("back") or "").strip()) if isinstance(rw, dict) else ("", "")
            if nf and nb and _honest(nf + " " + nb, " ".join([c["front"], c["back"], *wiped])):
                front, back, rewrote = nf, nb, True
                chk = self._ask("low", subj, CHECK.format(front=front, back=back), [pic])
                chk = chk if isinstance(chk, dict) else {"ok": False, "problems": ["Cyph could not check this picture"]}
            else:
                return {"verdict": "keep", "pic": pic, "front": front, "back": back, "rewrote": False,
                        "problems": ["The answer was only a label on the picture and Cyph found no honest new question. Keep old or bin."]}
        problems = [str(p) for p in chk.get("problems") or []] if not (chk.get("ok") and chk.get("answerable") is not False) else []
        if not problems and not (chk.get("ok") and chk.get("answerable") is not False):
            problems = ["Cyph was not sure this picture is right"]
        return {"verdict": "keep", "pic": pic, "front": front, "back": back, "rewrote": rewrote, "problems": problems}

    def _one(self, pid: str) -> dict:
        r = self.st.one("SELECT x.*, c.front AS old_front, c.back AS old_back, c.image_id AS old_image_id, s.name AS subject "
                        "FROM picture_fixes x JOIN cards c ON c.id=x.card_id LEFT JOIN subjects s ON s.id=c.subject_id WHERE x.id=?", (pid,))
        if not r:
            raise StudyError("no such picture check", 404)
        r["problems"] = json.loads(r["problems"] or "[]")
        r["rewrote"] = bool(r["rewrote"])
        return r

    def pending(self) -> list[dict]:
        return [self._one(r["id"]) for r in self.st.q("SELECT id FROM picture_fixes WHERE status='waiting' ORDER BY created, rowid")]

    def _drop_file(self, fid):
        if fid and not self.st.one("SELECT 1 FROM cards WHERE image_id=? LIMIT 1", (fid,)):
            self.st.run("DELETE FROM files WHERE id=?", (fid,))
            try:
                (self.st.folder / "files" / fid).unlink()
            except OSError:
                pass

    def decide(self, pid: str, action: str) -> dict:
        x = self._one(pid)
        if x["status"] != "waiting":
            raise StudyError("that picture check is already done", 409)
        if action == "use":
            if x["verdict"] == "bin" or not x["image_id"]:
                raise StudyError("there is no new picture to use; keep old or bin")
            self.st.edit_card(x["card_id"], {"front": x["front"], "back": x["back"], "image_id": x["image_id"]})
            status = "used"
        elif action == "keep":
            self._drop_file(x["image_id"])
            status = "kept"
        elif action == "bin":
            self.st.edit_card(x["card_id"], {"state": "suspended"})
            self._drop_file(x["image_id"])
            status = "binned"
        elif action == "retry":
            self.st.run("UPDATE picture_fixes SET status='redone' WHERE id=?", (pid,))
            self._drop_file(x["image_id"])
            return self.propose(x["card_id"])
        else:
            raise StudyError("action must be use, keep, bin or retry")
        self.st.run("UPDATE picture_fixes SET status=? WHERE id=?", (status, pid))
        self.svc.changed("study")
        return self._one(pid)

    # the pass over every picture card
    def status(self) -> dict:
        left = len(self._cards())
        waiting = self.st.one("SELECT COUNT(*) n FROM picture_fixes WHERE status='waiting'")["n"]
        return {"running": self.running, "waiting": waiting, "left": left, "made": self.made}

    def start(self) -> dict:
        if not self.svc.background:
            self.run()
            return self.status()
        with self._lock:
            if self.running:
                return self.status()
            self.running = True
        threading.Thread(target=self.run, daemon=True, name="picture-check").start()
        return self.status()

    def run(self) -> dict:
        self.running, self.made = True, 0
        try:
            for r in self._cards():
                try:
                    self.propose(r["id"])
                    self.made += 1
                except StudyError as e:
                    if e.code == 503:                     # no text reader on this machine: nothing can be checked
                        log.warning("picture check: %s", e)
                        break
                    log.warning("picture check: one card was skipped (%s)", e)
                except Exception as e:                    # one bad page never stops the rest
                    log.warning("picture check: one card failed (%s)", type(e).__name__)
                    if "429" in str(e):
                        break
            if self.made:
                self.svc.changed("study")
            return self.status()
        finally:
            self.running = False
