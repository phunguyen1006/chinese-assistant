"""Package only the add-on runtime and its bundled resources."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent
source = root / "addon"
target = root / "dist" / "Chinese-Learning-Assistant-1.1.ankiaddon"
target.parent.mkdir(exist_ok=True)
with ZipFile(target, "w", compression=ZIP_DEFLATED) as archive:
    for f in sorted(source.iterdir()):
        if f.name in {"meta.json", ".DS_Store"} or not f.is_file():
            continue
        if f.suffix in {".py", ".css", ".js", ".json", ".txt", ".md"} or f.name in {
            "GPL",
            "LGPL",
        }:
            archive.write(f, f.name)
with ZipFile(target) as check:
    assert check.testzip() is None
    assert {"manifest.json", "__init__.py", "ui.css", "ui.js"} <= set(check.namelist())
print(target)
