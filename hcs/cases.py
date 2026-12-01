"""Case library: validation, dimension profiles, phase hints and analogue search.

A case is a snapshot of one polity at one year, scored 0–3 on registry indicators,
each score carrying a confidence level and evidence. See cases/_schema.yaml.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import yaml

from . import paths
from .indicators import Registry, load as load_registry

OUTCOME_TYPES = {"collapse", "dissolved", "survived", "reformed", "transformed", "ongoing"}
MIN_SHARED_DIMS = 3


@dataclass
class Case:
    id: str
    name: str
    snapshot_year: int | None
    outcome: dict
    scores: dict
    status: str
    path: Path | None = None
    raw: dict | None = None

    @property
    def years_to_outcome(self) -> int | None:
        y = (self.outcome or {}).get("year")
        if y is None or self.snapshot_year is None:
            return None
        return int(y) - int(self.snapshot_year)


def load_case(path: str | Path) -> Case:
    path = Path(path)
    d = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return Case(
        id=d.get("id") or path.stem, name=d.get("name", path.stem),
        snapshot_year=d.get("snapshot_year"), outcome=d.get("outcome") or {},
        scores=d.get("scores") or {}, status=d.get("status", "provisional"), path=path, raw=d,
    )


def load_library(directory: str | Path | None = None) -> list[Case]:
    directory = Path(directory) if directory else paths.repo_root() / "cases"
    return [load_case(p) for p in sorted(directory.glob("*.yaml")) if not p.name.startswith("_")]


# --------------------------------------------------------------------------- validation
def validate(case: Case, reg: Registry | None = None) -> tuple[list[str], list[str]]:
    reg = reg or load_registry()
    errors, warnings = [], []
    if case.outcome and case.outcome.get("type") not in OUTCOME_TYPES:
        errors.append(f"outcome.type 必须是 {sorted(OUTCOME_TYPES)} 之一")
    for ind_id, s in case.scores.items():
        if ind_id not in reg.indicators:
            errors.append(f"{ind_id}: 指标不在注册表中")
            continue
        if not isinstance(s, dict) or "value" not in s:
            errors.append(f"{ind_id}: 需要 value 字段")
            continue
        v = s["value"]
        if not isinstance(v, int) or not 0 <= v <= 3:
            errors.append(f"{ind_id}: value 必须是 0–3 的整数，收到 {v!r}")
        conf = str(s.get("confidence", "medium")).lower()
        if conf not in {"high", "medium", "med", "low"}:
            errors.append(f"{ind_id}: confidence 必须是 high/medium/low")
        ev = s.get("evidence") or []
        if conf == "high" and not ev:
            warnings.append(f"{ind_id}: high 置信度但没有证据")
        if ev and all("(D)" in str(e) for e in ev) and conf != "low":
            warnings.append(f"{ind_id}: 仅有 D 级证据，置信度应为 low")
    if case.status != "verified":
        warnings.append(f"status={case.status}：评分尚未对照原始证据核实")
    return errors, warnings


# --------------------------------------------------------------------------- profiles
def profile(case: Case, reg: Registry | None = None) -> dict:
    """Confidence-weighted mean score per dimension, with coverage."""
    reg = reg or load_registry()
    by_dim = reg.by_dim()
    out: dict = {}
    tot_w = tot_wv = 0.0
    for dim, inds in by_dim.items():
        w_sum = wv_sum = 0.0
        n = 0
        for ind in inds:
            s = case.scores.get(ind.id)
            if not isinstance(s, dict) or "value" not in s:
                continue
            w = reg.weight(s.get("confidence"))
            w_sum += w
            wv_sum += w * s["value"]
            n += 1
        if n:
            out[dim] = {"score": wv_sum / w_sum, "n": n, "n_total": len(inds), "weight": w_sum / n}
            tot_w += w_sum
            tot_wv += wv_sum
    out["_overall"] = (tot_wv / tot_w) if tot_w else None
    return out


def phase_hint(prof: dict) -> str:
    """Transparent but crude rule (see framework/coordinate-system.md)."""
    s = prof.get("_overall")
    if s is None:
        return "无法判定（无评分）"
    d2 = prof.get("D2", {}).get("score", 0)
    d3 = prof.get("D3", {}).get("score", 0)
    if s < 0.75:
        return "扩张/稳定"
    if s < 1.5:
        return "饱和/滞胀"
    if max(d2, d3) >= 2:
        return "危机（单一时点无法区分危机与萧条-重组）"
    return "饱和（高压）"


# --------------------------------------------------------------------------- analogues
def similarity(p1: dict, p2: dict) -> tuple[float | None, list[str]]:
    shared = [d for d in p1 if not d.startswith("_") and d in p2]
    if len(shared) < MIN_SHARED_DIMS:
        return None, shared
    num = den = 0.0
    for d in shared:
        w = min(p1[d]["weight"], p2[d]["weight"])
        num += w * abs(p1[d]["score"] - p2[d]["score"])
        den += w
    return (1 - num / (3 * den)) if den else None, shared


def compare(target: Case, library: list[Case], reg: Registry | None = None, top: int = 5,
            threshold: float = 0.75) -> dict:
    reg = reg or load_registry()
    pt = profile(target, reg)
    rows = []
    for c in library:
        if c.id == target.id:
            continue
        sim, shared = similarity(pt, profile(c, reg))
        if sim is not None:
            rows.append({"case": c, "sim": sim, "shared": shared})
    rows.sort(key=lambda r: r["sim"], reverse=True)
    close = [r for r in rows if r["sim"] >= threshold]
    tally: dict[str, int] = {}
    for r in close:
        t = r["case"].outcome.get("type", "unknown")
        tally[t] = tally.get(t, 0) + 1
    return {"target": target, "profile": pt, "matches": rows[:top], "close_n": len(close),
            "close_outcomes": tally, "library_n": len(library), "threshold": threshold}
