"""Every third-party module the server code imports is in requirements-server.txt. A missing one is not caught by any
other test (the dev machine has it) and shows up on the server as "import failed (ModuleNotFoundError)"."""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# import name -> the pip package that provides it
PACKAGE = {"pptx": "python-pptx", "PIL": "pillow", "google": "google-genai", "anthropic": "anthropic", "rapidocr_onnxruntime": "rapidocr-onnxruntime"}
PROVIDED_BY = {"google.oauth2": "anthropic",          # google-auth comes with anthropic[vertex]
               "pydantic": "fastapi", "starlette.responses": "fastapi"}


def imported() -> set[str]:
    names = set()
    for f in (ROOT / "cyph" / "core").glob("*.py"):
        for m in re.finditer(r"^\s*(?:from\s+([A-Za-z_][\w.]*)\s+import|import\s+([A-Za-z_][\w.]*))", f.read_text(encoding="utf-8"), re.M):
            mod = m.group(1) or m.group(2)
            if mod.startswith(".") or mod.split(".")[0] in ("cyph", "__future__"):
                continue
            names.add(mod)
    return {n for n in names if n.split(".")[0] not in sys.stdlib_module_names}


def required() -> set[str]:
    out = set()
    for ln in (ROOT / "requirements-server.txt").read_text(encoding="utf-8").splitlines():
        ln = ln.split("#")[0].strip()
        if ln:
            out.add(re.split(r"[\[=<>~! ]", ln)[0].lower())
    return out


class TestServerRequirements(unittest.TestCase):
    def test_every_third_party_import_is_a_server_requirement(self):
        need = required()
        missing = []
        for mod in sorted(imported()):
            top = mod.split(".")[0]
            pkg = PROVIDED_BY.get(mod) or PACKAGE.get(top, top)
            if pkg.lower() not in need:
                missing.append(f"{mod} (pip: {pkg})")
        self.assertEqual(missing, [], "add these to requirements-server.txt")


if __name__ == "__main__":
    unittest.main()
