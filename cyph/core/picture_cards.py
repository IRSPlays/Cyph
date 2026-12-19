"""A second pass over every imported PDF for the cards that need a picture: a diagram, graph, structure or
apparatus, never a table. The first import sent the PDF as a file, which the free model may only read as text, so here each page goes as a
picture the model can see. New cards are drafts for him to keep or bin; each PDF is done once; no card is repeated."""
from __future__ import annotations

import io
import json
import logging
import threading

from PIL import Image

from .flow_import import _cut, crop_whole, find_crop, for_model, pdf_figures, pdf_pages, snap, source_figures, source_page_image, whole
from .study import CARD_RULES, PICTURE_KINDS, PICTURE_RULE, StudyError, is_visual, parse_json, sysfor

log = logging.getLogger(__name__)

PAGES_PER_CALL = 8
MAX_PAGES = 60
PROMPT = ("These are pictures of pages from \"{title}\": {which}. Write flashcards ONLY for what needs a "
          "picture to learn: a labelled diagram, apparatus, graph, structure or flow chart on these pages. Skip pages "
          "with none. Each card has \"image\": {{\"picture\": which picture (1 is the first in this message), \"kind\": ..., \"box\": [ymin, xmin, ymax, xmax] on a 0..1000 "
          "scale around the WHOLE visual, with its title and labels}}. " + PICTURE_RULE + " Facts from the pages only. " + CARD_RULES.replace("{", "{{").replace("}", "}}") +
          " He already has these cards, do not repeat them:\n{have}\n"
          'Reply with JSON only: {{"cards": [{{"front": ..., "back": ..., "image": {{"picture": ..., "kind": ..., "box": [...]}}}}]}}.')

SORT = ("Each picture here was cut from a lesson for a flashcard. Say what each one is: " + PICTURE_KINDS + ". "
        'Reply with JSON only, in the order of the pictures: {"kinds": ["...", ...]}.')


class PictureCards:
    def __init__(self, svc):
        self.svc, self.st = svc, svc.store
        self._lock = threading.Lock()
        self.running = False
        self._again = False

    def _done(self) -> list[str]:
        try:
            return json.loads(self.st._kv("pictures:done") or "[]")
        except ValueError:
            return []

    def status(self) -> dict:
        try:
            last = json.loads(self.st._kv("pictures:last") or "{}")
        except ValueError:
            last = {}
        return {"running": self.running, "done": len(self._done()), "made": int(last.get("made") or 0)}

    def start(self) -> dict:
        if not self.svc.background:
            self.run()
            return self.status()
        with self._lock:
            if self.running:
                self._again = True                       # a PDF arrived mid-pass: go round once more after
                return self.status()
            self.running = True
        threading.Thread(target=self._loop, daemon=True, name="picture-cards").start()
        return self.status()

    def _loop(self):
        while True:
            self._again = False
            self.run()
            with self._lock:
                if not self._again:
                    return
                self.running = True

    def run(self) -> dict:
        self.running = True
        made = sources = 0
        try:
            self._recut()
            self._drop_tables()
            done = self._done()
            rows = self.st.q("SELECT s.* FROM sources s JOIN files f ON f.id=s.file_id WHERE s.status='ready' "
                             "AND f.mime='application/pdf' ORDER BY s.created")
            for src in rows:
                if src["id"] in done:
                    continue
                try:
                    made += self._one(dict(src))
                except Exception as e:                    # one bad PDF never stops the rest
                    log.warning("picture cards: a PDF failed (%s)", type(e).__name__)
                    if "429" in str(e) or getattr(e, "code", 0) == 429:
                        break                             # today's free requests are gone: stop, try again next time
                    continue
                done.append(src["id"])
                sources += 1
                self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("pictures:done", json.dumps(done)))
            self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("pictures:last", json.dumps({"made": made, "sources": sources})))
            if made:
                self.svc.changed("study")
                check = getattr(self.svc, "picture_check", None)
                if check and self.svc.background:
                    check.start()                         # the new pictures are cut down to just the drawing, for him to approve
            return {"sources": sources, "made": made}
        finally:
            self.running = False

    def _recut(self):
        """Once: the pictures cut before the box was allowed to grow often lost half a table. Each is found again on its page
        and cut whole. Pictures he added himself have other names and are left alone; the old file stays."""
        if self.st._kv("pictures:recut"):
            return
        rows = self.st.q("SELECT c.id, c.source_id, c.image_id, f.name FROM cards c JOIN files f ON f.id=c.image_id "
                         "WHERE c.source_id IS NOT NULL AND (f.name LIKE 'card-p%' OR f.name LIKE 'exam-c-p%') ORDER BY c.source_id, f.name")
        at, page, figs, fixed = (None, 0), None, {}, 0
        for r in rows:
            try:
                where = (r["source_id"], int(r["name"].rsplit("-p", 1)[1].split(".")[0]))
                if where[0] != at[0]:
                    figs = {}
                    figs = source_figures(self.st, where[0])
                if where != at:
                    at, page = where, None
                    page = Image.open(io.BytesIO(source_page_image(self.st, *where))).convert("RGB")
                got = self.st.get_file(r["image_id"])
                px = find_crop(page, Image.open(io.BytesIO(got[1])).convert("RGB")) if page and got else None
                if not px:
                    continue
                new = snap(page.size, px, figs.get(where[1], ())) or whole(page, px)
                if new == px:
                    continue
                fid = self.st.put_file(r["name"], "image/png", _cut(page, new))
                self.st.run("UPDATE cards SET image_id=? WHERE id=? AND image_id=?", (fid, r["id"], r["image_id"]))
                fixed += 1
            except Exception as e:                        # one that can't be cut again keeps the picture it has
                log.warning("picture cards: one was not cut again (%s)", type(e).__name__)
        self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("pictures:recut", "1"))
        log.info("picture cards: %d of %d cut again", fixed, len(rows))
        if fixed:
            self.svc.changed("study")

    def _drop_tables(self):
        """Once: the drafts made while tables still counted as pictures lose those pictures; the cards stay. Cards he kept and
        pictures he added are left alone."""
        if self.st._kv("pictures:sorted"):
            return
        rows = self.st.q("SELECT c.id, c.image_id FROM cards c JOIN files f ON f.id=c.image_id WHERE c.state='draft' "
                         "AND (f.name LIKE 'card-p%' OR f.name LIKE 'exam-c-p%') ORDER BY c.rowid")
        got = [(r, f[1]) for r in rows if (f := self.st.get_file(r["image_id"]))]
        off = 0
        try:
            for at in range(0, len(got), PAGES_PER_CALL):
                batch = got[at:at + PAGES_PER_CALL]
                reply = parse_json(self.svc.ai.generate(sysfor(""), SORT, [{"mime": "image/jpeg", "data": for_model(d)} for _, d in batch]))
                kinds = reply.get("kinds") if isinstance(reply, dict) else reply
                if not isinstance(kinds, list) or len(kinds) != len(batch):
                    continue                              # can't tell which is which: leave these as they are
                for (r, _), kind in zip(batch, kinds):
                    if not is_visual({"kind": kind}):
                        self.st.run("UPDATE cards SET image_id=NULL WHERE id=? AND image_id=? AND state='draft'", (r["id"], r["image_id"]))
                        off += 1
            self.st.run("INSERT OR REPLACE INTO kv(k, v) VALUES(?,?)", ("pictures:sorted", "1"))
        except Exception as e:                            # no requests left today: again next time
            log.warning("picture cards: the old drafts were not sorted (%s)", type(e).__name__)
        if off:
            self.svc.changed("study")

    def _one(self, src: dict) -> int:
        got = self.st.get_file(src["file_id"])
        if not got:
            raise StudyError("the original is gone")
        drawn = pdf_pages(got[1], MAX_PAGES)
        pages, figs = drawn["pages"], pdf_figures(got[1])
        # the real page number of each drawn page (a page that could not be drawn is left out of `pages`)
        nums = [k for k in range(1, len(pages) + len(drawn["failed"]) + 1) if k not in set(drawn["failed"])][:len(pages)]
        note = self.st.one("SELECT id, topic_id FROM notes WHERE source_id=? ORDER BY created LIMIT 1", (src["id"],))
        topic_id = src.get("topic_id") or (note["topic_id"] if note else None)
        subj = self.st.one("SELECT name FROM subjects WHERE id=?", (src["subject_id"],))
        made = 0
        for at in range(0, len(pages), PAGES_PER_CALL):
            batch = pages[at:at + PAGES_PER_CALL]
            have = [r["front"] for r in self.st.q("SELECT front FROM cards WHERE subject_id=? AND state<>'suspended'", (src["subject_id"],))]
            have_set = {h.strip().lower() for h in have}
            which = ", ".join(f"Picture {i + 1} is page {nums[at + i]}" for i in range(len(batch)))
            prompt = PROMPT.format(which=which, title=src["title"], have="\n".join(f"- {h}" for h in have[-150:]) or "(none)")
            reply = parse_json(self.svc.ai.generate(sysfor(subj["name"] if subj else ""), prompt,
                                                    [{"mime": "image/jpeg", "data": for_model(p)} for p in batch]))
            cards = reply.get("cards") if isinstance(reply, dict) else reply
            for c in cards if isinstance(cards, list) else []:
                if not isinstance(c, dict) or not isinstance(c.get("image"), dict) or not is_visual(c["image"]):
                    continue                              # this pass adds picture cards only
                front, back = str(c.get("front") or "").strip(), str(c.get("back") or "").strip()
                if not front or not back or front.lower() in have_set:
                    continue
                try:
                    pic = int(c["image"].get("picture") or 0)
                    if not 1 <= pic <= len(batch):
                        continue
                    page = nums[at + pic - 1]
                    crop = crop_whole(batch[pic - 1], c["image"].get("box"), figs.get(page, ()))
                except (StudyError, TypeError, ValueError):
                    continue                              # a picture card without its picture is no use
                fid = self.st.put_file(f"card-p{page}.png", "image/png", crop)
                card = self.st.add_card(src["subject_id"], front, back, "draft", None, note["id"] if note else None,
                                        image_id=fid, source_id=src["id"])
                if topic_id:
                    self.st.run("UPDATE cards SET topic_id=? WHERE id=?", (topic_id, card["id"]))
                have_set.add(front.lower())
                made += 1
        return made
