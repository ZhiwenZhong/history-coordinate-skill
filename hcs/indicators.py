"""Indicator registry loaded from framework/indicators.yaml."""
from __future__ import annotations

from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import yaml

from . import paths


@dataclass(frozen=True)
class Indicator:
    id: str
    dim: str
    name: str
    mechanism: str
    premodern_proxy: str = ""
    modern_proxy: str = ""
    data_sources: tuple = ()
    anchors: dict = field(default_factory=dict)


@dataclass(frozen=True)
class Registry:
    version: str
    dimensions: dict          # {"D1": {"name": ..., "question": ...}}
    indicators: dict          # {id: Indicator}
    confidence_weights: dict  # {"high": 1.0, ...}

    def by_dim(self) -> dict[str, list[Indicator]]:
        out: dict[str, list[Indicator]] = {d: [] for d in self.dimensions}
        for ind in self.indicators.values():
            out.setdefault(ind.dim, []).append(ind)
        return out

    def weight(self, confidence: str | None) -> float:
        key = (confidence or "medium").lower()
        key = {"med": "medium", "mid": "medium"}.get(key, key)
        return float(self.confidence_weights.get(key, self.confidence_weights.get("medium", 0.6)))


def load(path: str | Path | None = None) -> Registry:
    path = Path(path) if path else paths.repo_root() / "framework" / "indicators.yaml"
    return _load(str(path))


@lru_cache(maxsize=4)
def _load(path: str) -> Registry:
    data = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    inds = {}
    for d in data["indicators"]:
        if d["dim"] not in data["dimensions"]:
            raise ValueError(f"{d['id']}: 未知维度 {d['dim']}")
        if not d["id"].startswith(d["dim"] + "."):
            raise ValueError(f"{d['id']}: id 前缀必须与维度 {d['dim']} 一致")
        inds[d["id"]] = Indicator(
            id=d["id"], dim=d["dim"], name=d["name"], mechanism=d["mechanism"],
            premodern_proxy=d.get("premodern_proxy", ""), modern_proxy=d.get("modern_proxy", ""),
            data_sources=tuple(d.get("data_sources") or ()), anchors=d.get("anchors") or {},
        )
    return Registry(
        version=str(data.get("version", "")),
        dimensions=data["dimensions"],
        indicators=inds,
        confidence_weights=data.get("confidence_weights") or {"high": 1.0, "medium": 0.6, "low": 0.3},
    )
