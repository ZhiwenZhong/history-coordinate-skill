"""Export the skill's data for the web UI: ui/data.json; optionally assemble the public site.

    .venv/bin/python ui/build.py                 # refresh ui/data.json
    .venv/bin/python ui/build.py --site _site    # also build the GitHub Pages site in _site/

Run it again after editing SKILL.md, framework/*.yaml, framework/*.md or cases/*.yaml.

ui/vendor/anthropic-sdk-1.12.0.mjs is the official @anthropic-ai/sdk 1.12.0 bundled for browsers:
    npm install @anthropic-ai/sdk@1.12.0 esbuild@0.25.12
    echo 'export { default, default as Anthropic } from "@anthropic-ai/sdk";' > entry.mjs
    npx esbuild entry.mjs --bundle --format=esm --platform=browser --minify --legal-comments=eof \\
        --outfile=anthropic-sdk-1.12.0.mjs
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from hcs import cases, indicators, mechanisms  # noqa: E402
from hcs.mechanisms import _tidy  # noqa: E402

DOCS = {
    "coordinate-system": "framework/coordinate-system.md",
    "analogy-checklist": "framework/analogy-checklist.md",
    "evidence-tiers": "framework/evidence-tiers.md",
    "functional-equivalence": "framework/functional-equivalence.md",
    "research": "references/research.md",
}


def _t(x):
    return _tidy(x) if isinstance(x, str) else x


def skill_body() -> str:
    text = (ROOT / "SKILL.md").read_text(encoding="utf-8")
    if text.startswith("---"):
        text = text.split("---", 2)[2]
    return text.strip()


def build() -> dict:
    reg = indicators.load()
    canon = mechanisms.load(reg=reg)
    lib = cases.load_library()
    return {
        "version": canon.version,
        "skill": skill_body(),
        "dimensions": reg.dimensions,
        "confidence_weights": reg.confidence_weights,
        "indicators": [
            {"id": i.id, "dim": i.dim, "name": i.name, "mechanism": _t(i.mechanism),
             "premodern_proxy": i.premodern_proxy, "modern_proxy": i.modern_proxy,
             "data_sources": list(i.data_sources), "anchors": {str(k): v for k, v in i.anchors.items()}}
            for i in reg.indicators.values()
        ],
        "sources": {
            sid: {"title": s["title"], "author": s.get("author", ""), "tier": s.get("tier", ""),
                  "worldview": _t(s.get("worldview", "")), "blind_spots": s.get("blind_spots") or [],
                  "use_in_tool": s.get("use_in_tool", "")}
            for sid, s in canon.sources.items()
        },
        "mechanisms": [
            {"id": m.id, "source": m.source, "type": m.type, "name": m.name, "locus": m.locus,
             "statement": _t(m.statement), "quote": m.quote, "signals": list(m.signals),
             "indicators": list(m.indicators), "cases": list(m.cases), "counter": _t(m.counter),
             "confidence": m.confidence}
            for m in canon.mechanisms.values()
        ],
        "cases": [
            {"id": c.id, "name": c.name, "polity": c.raw.get("polity", ""), "level": c.raw.get("level", ""),
             "snapshot_year": c.snapshot_year, "status": c.status, "outcome": c.outcome,
             "scores": c.scores, "survival_mechanisms": c.raw.get("survival_mechanisms") or []}
            for c in lib
        ],
        "docs": {k: (ROOT / p).read_text(encoding="utf-8") for k, p in DOCS.items()},
    }


SITE_FILES = ["index.html", "app.js", "agent.js", "hcs.js", "data.json", "config.json", "vendor"]


def relay_origin() -> str:
    """The free-mode relay named in ui/config.json, as an origin ("" when none is set)."""
    from urllib.parse import urlsplit
    relay = json.loads((ROOT / "ui" / "config.json").read_text(encoding="utf-8")).get("relay") or ""
    if not relay:
        return ""
    u = urlsplit(relay)
    assert u.scheme == "https" and u.netloc, f"ui/config.json: relay must be an https URL, got {relay!r}"
    return f"{u.scheme}://{u.netloc}"


def csp(relay: str = "") -> str:
    """The public site may talk only to itself, api.anthropic.com (visitors' own keys) and the free-mode relay.
    (Not added to ui/index.html itself: inside claude.ai the host sets its own policy.)"""
    return ("default-src 'none'; script-src 'self' https://cdnjs.cloudflare.com; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; "
            f"connect-src 'self' https://api.anthropic.com{' ' + relay if relay else ''}; "
            "img-src 'self' data:; base-uri 'none'; form-action 'none'")


def site(out: Path) -> None:
    """Assemble the static site for GitHub Pages in `out`."""
    import shutil
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    for name in SITE_FILES:
        src = ROOT / "ui" / name
        (shutil.copytree if src.is_dir() else shutil.copy2)(src, out / name)
    html = (out / "index.html").read_text(encoding="utf-8")
    marker = '<meta charset="utf-8">'
    assert marker in html
    html = html.replace(marker, f'{marker}\n<meta http-equiv="Content-Security-Policy" content="{csp(relay_origin())}">', 1)
    (out / "index.html").write_text(html, encoding="utf-8")
    (out / ".nojekyll").write_text("")
    print(f"✓ site → {out}")


def main() -> None:
    out = ROOT / "ui" / "data.json"
    out.write_text(json.dumps(build(), ensure_ascii=False, separators=(",", ":"), default=str) + "\n",
                   encoding="utf-8")
    print(f"✓ {out.relative_to(ROOT)} ({out.stat().st_size / 1024:.0f} KB)")
    if "--site" in sys.argv:
        site(Path(sys.argv[sys.argv.index("--site") + 1]).resolve())


if __name__ == "__main__":
    main()
