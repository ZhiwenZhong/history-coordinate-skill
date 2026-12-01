"""Locate the repository root (where framework/indicators.yaml lives)."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

MARKER = Path("framework") / "indicators.yaml"


@lru_cache(maxsize=1)
def repo_root() -> Path:
    env = os.environ.get("HCS_HOME")
    if env:
        return Path(env).expanduser().resolve()
    for start in (Path.cwd(), Path(__file__).resolve().parent):
        for p in (start, *start.parents):
            if (p / MARKER).exists():
                return p
    return Path(__file__).resolve().parent.parent
