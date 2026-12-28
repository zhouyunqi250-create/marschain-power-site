"""Package the approved report into the existing content-addressed runtime."""
from __future__ import annotations

import base64
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ARTWORK = ROOT / "assets/mars-masthead-20261029.png"
REPORT_SOURCES = (
    Path(__file__), ROOT / "share_report.py", ROOT / "report_burn.py", ROOT / "share_report_helpers.js",
    ROOT / "report_locales.js",
    ROOT / "report_equation.js", ROOT / "report_burn.js", ROOT / "report_daily_live_data.js", ROOT / "report_unified_canvas.js",
    ROOT / "report_english_canvas.js", ROOT / "report_compact_canvas.js",
    ROOT / "report_pair_canvas.js", ROOT / "report_season_canvas.js", ROOT / "report_snow.js", ROOT / "share_report_ui.js", ARTWORK,
)


def report_runtime(*, include_ui: bool = True) -> str:
    artwork = "data:image/png;base64," + base64.b64encode(ARTWORK.read_bytes()).decode("ascii")
    renderers = []
    for name in ("report_unified_canvas.js", "report_english_canvas.js"):
        renderer = (ROOT / name).read_text(encoding="utf-8")
        renderer, count = re.subn(
            r"image\.src='assets/mars-masthead-20261029\.png\?v=[a-f0-9]+';",
            "image.src=marsReportArtworkUri;", renderer,
        )
        if count != 1:
            raise RuntimeError("Approved report artwork marker changed: " + name)
        renderers.append(renderer)
    # All four languages share the original image bytes. Duplicating its base64
    # would enlarge the public runtime and risk its existing upload size limit.
    parts = ["(() => { const marsReportArtworkUri=" + json.dumps(artwork) + ";"]
    parts.extend((ROOT / name).read_text(encoding="utf-8") for name in (
        "share_report_helpers.js", "report_locales.js", "report_equation.js", "report_burn.js", "report_daily_live_data.js"))
    parts.extend(renderers)
    parts.append((ROOT / "report_compact_canvas.js").read_text(encoding="utf-8"))
    parts.append((ROOT / "report_pair_canvas.js").read_text(encoding="utf-8"))
    parts.append((ROOT / "report_season_canvas.js").read_text(encoding="utf-8"))
    parts.append((ROOT / "report_snow.js").read_text(encoding="utf-8"))
    if include_ui:
        parts.append((ROOT / "share_report_ui.js").read_text(encoding="utf-8"))
    parts.append("})();")
    return "\n".join(parts)
