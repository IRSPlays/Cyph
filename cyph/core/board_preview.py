"""A small picture of what is on a board, for its card in the gallery (his ask, 18 Dec 2026). Drawn by the same code
Cyph uses to look at a board (board_eyes.picture, pictures included), and kept until anything on the board changes."""
from __future__ import annotations

import base64
import hashlib
import threading

from . import board_eyes as eyes

SIDE = 352                      # the gallery card is 176 x 120: twice that, for the iPad's screen
KEEP = 300                      # boards remembered at once
_cache: dict[str, tuple[str, dict]] = {}
_lock = threading.Lock()


def _stamp(store, bid: str) -> str:
    """Changes whenever an item is added, moved, resized, rewritten or deleted, without reading the items themselves."""
    h = hashlib.sha1()
    for r in store.q("SELECT id, x, y, w, h, length(data) n FROM board_items WHERE board_id=? ORDER BY rowid", (bid,)):
        h.update(f"{r['id']},{r['x']},{r['y']},{r['w']},{r['h']},{r['n']};".encode())
    return h.hexdigest()


def preview_of(store, bid: str) -> dict:
    """{"mime": "image/jpeg", "data": base64} of the whole board; empty strings for an empty board."""
    stamp = _stamp(store, bid)
    with _lock:
        hit = _cache.get(bid)
    if hit and hit[0] == stamp:
        return hit[1]
    items = store.board(bid)["items"]                  # a missing board raises "no such board" (404) here
    if not items:
        out = {"mime": "", "data": ""}
    else:
        def files(fid):
            got = store.get_file(fid)
            return got[1] if got else None
        view = eyes.union(eyes.box_of(it) for it in items)
        out = {"mime": "image/jpeg", "data": base64.b64encode(eyes.picture(items, view, side=SIDE, files=files, fmt="JPEG")).decode()}
    with _lock:
        _cache[bid] = (stamp, out)
        while len(_cache) > KEEP:
            _cache.pop(next(iter(_cache)))
    return out
