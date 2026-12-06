"""The web UI (ui/) must agree with the Python package."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from hcs import cases, indicators, mechanisms

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ui"))
import build  # noqa: E402

RUN = """
function run() {
  const H = HCSLib.make(DATA);
  const out = {};
  for (const c of H.data.cases) {
    const r = H.compare(c.id, c.scores);
    out[c.id] = { overall: r.profile._overall, phase: H.phaseHint(r.profile),
                  dims: Object.fromEntries(H.dims.filter(d => r.profile[d]).map(d => [d, r.profile[d].score])),
                  matches: r.matches.map(m => [m.id, m.sim]), triggered: H.triggered(c.scores).map(t => t.id) };
  }
  return JSON.stringify(out);
}
"""


def _js_runner():
    """A working JavaScript engine: node, or macOS's built-in one (JavaScriptCore via osascript)."""
    node = shutil.which("node")
    if node and subprocess.run([node, "--version"], capture_output=True).returncode == 0:
        return [node, "-e"], "var HCSLib = module.exports;\nconsole.log(run());"
    if sys.platform == "darwin" and shutil.which("osascript"):
        return ["osascript", "-l", "JavaScript", "-e"], "run();"
    return None, None


def _node():
    node = shutil.which("node")
    return node if node and subprocess.run([node, "--version"], capture_output=True).returncode == 0 else None


def test_agent_js():
    """The tool loop in ui/agent.js, against a fake Anthropic client (tests/ui_agent_test.js)."""
    node = _node()
    if not node:
        pytest.skip("no working node")
    proc = subprocess.run([node, str(ROOT / "tests" / "ui_agent_test.js")], capture_output=True, text=True)
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_relay_js():
    """The free-mode relay (relay/worker.js), with Google's endpoint faked (tests/relay_test.mjs)."""
    node = _node()
    if not node:
        pytest.skip("no working node")
    proc = subprocess.run([node, str(ROOT / "tests" / "relay_test.mjs")], capture_output=True, text=True)
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_csp_allows_the_relay_only():
    assert "connect-src 'self' https://api.anthropic.com;" in build.csp("")
    c = build.csp("https://hcs-relay.example.workers.dev")
    assert "connect-src 'self' https://api.anthropic.com https://hcs-relay.example.workers.dev;" in c


def test_site_build(tmp_path):
    import re
    out = tmp_path / "site"
    build.site(out)
    html = (out / "index.html").read_text(encoding="utf-8")
    assert f"connect-src 'self' https://api.anthropic.com{(' ' + build.relay_origin()) if build.relay_origin() else ''};" in html
    assert json.loads((out / "config.json").read_text(encoding="utf-8")).keys() >= {"relay"}
    assert not re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", html), "inline scripts would be blocked by the CSP"
    for src in re.findall(r'<script src="([^"]+)"', html):
        assert src.startswith("https://cdnjs.cloudflare.com/") or (out / src).is_file(), src
        if src.startswith("https://"):
            assert 'integrity="sha384-' in html.split(src, 1)[1].split(">", 1)[0], f"{src} needs an integrity hash"
    sdk = re.search(r'SDK_URL = "\./(vendor/[^"]+)"', (out / "app.js").read_text(encoding="utf-8")).group(1)
    assert (out / sdk).is_file()
    assert (out / "data.json").is_file() and (out / ".nojekyll").is_file()


def test_data_json_is_current():
    committed = json.loads((ROOT / "ui" / "data.json").read_text(encoding="utf-8"))
    fresh = json.loads(json.dumps(build.build(), ensure_ascii=False, default=str))
    assert committed == fresh, "ui/data.json is stale: run `python ui/build.py`"


def test_js_port_matches_python():
    cmd, tail = _js_runner()
    if not cmd:
        pytest.skip("no working JavaScript engine")
    src = (ROOT / "ui" / "hcs.js").read_text(encoding="utf-8")
    data = (ROOT / "ui" / "data.json").read_text(encoding="utf-8")
    if cmd[0] != "osascript":  # node: run hcs.js as a CommonJS module
        src = "var module = {exports: {}};\n" + src
    script = f"{src}\nvar DATA = {data};\n{RUN}\n{tail}"
    proc = subprocess.run([*cmd, script], capture_output=True, text=True)
    assert proc.returncode == 0, proc.stderr
    got = json.loads(proc.stdout)

    reg = indicators.load()
    canon = mechanisms.load(reg=reg)
    lib = cases.load_library()
    for c in lib:
        res = cases.compare(c, lib, reg)
        prof = res["profile"]
        g = got[c.id]
        assert g["overall"] == pytest.approx(prof["_overall"])
        assert g["phase"] == cases.phase_hint(prof)
        assert g["dims"] == pytest.approx({d: v["score"] for d, v in prof.items() if not d.startswith("_")})
        assert [m[0] for m in g["matches"]] == [m["case"].id for m in res["matches"]]
        assert [m[1] for m in g["matches"]] == pytest.approx([m["sim"] for m in res["matches"]])
        assert g["triggered"] == [m.id for m, _ in mechanisms.triggered(c, canon)]
