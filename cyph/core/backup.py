"""Automatic nightly SQLite backup for StudyStore with rotation."""
from __future__ import annotations

from datetime import datetime
from pathlib import Path
import sqlite3
import threading
import time


class StudyBackup:
    """Performs safe online SQLite backups under store.lock and prunes old snapshots."""

    def __init__(self, store, backup_dir: Path | str | None = None, keep: int = 14):
        self.st = store
        db_file = getattr(store, "path", None)
        base = Path(backup_dir) if backup_dir else (Path(db_file).parent / "backups" if db_file else Path("study_backups"))
        self.dir = base
        self.keep = max(1, int(keep))
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def _files(self) -> list[Path]:
        if not self.dir.exists():
            return []
        return sorted(self.dir.glob("study-*.db"), key=lambda p: p.name, reverse=True)

    def status(self) -> dict:
        files = self._files()
        return {
            "backup_dir": str(self.dir),
            "count": len(files),
            "latest": files[0].name if files else None,
            "files": [{"name": f.name, "bytes": f.stat().st_size} for f in files[:self.keep]],
        }

    def run_once(self, force: bool = False) -> dict | None:
        self.dir.mkdir(parents=True, exist_ok=True)
        today_prefix = f"study-{datetime.now().strftime('%Y-%m-%d')}-"
        if not force and any(f.name.startswith(today_prefix) for f in self._files()):
            return None
        name = f"study-{datetime.now().strftime('%Y-%m-%d-%H%M%S-%f')}.db"
        dst_path = self.dir / name
        with self.st.lock:
            dst = sqlite3.connect(str(dst_path))
            try:
                self.st.db.backup(dst)
            finally:
                dst.close()
        for old in self._files()[self.keep:]:
            try:
                old.unlink()
            except OSError:
                pass
        return {"name": name, "path": str(dst_path), "bytes": dst_path.stat().st_size, "count": len(self._files())}

    def start(self, interval_seconds: float = 3600.0) -> None:
        if self._thread and self._thread.is_alive():
            return

        def _loop():
            while not self._stop.wait(interval_seconds):
                try:
                    self.run_once(force=False)
                except Exception:
                    pass

        self._thread = threading.Thread(target=_loop, daemon=True, name="study-backup")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
