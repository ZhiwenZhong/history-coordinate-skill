"""Relative material power: COW Composite Index of National Capability (CINC) and
configurable extensions.

Standard CINC (Singer, Bremer & Stuckey 1972; COW National Material Capabilities):
the mean of a state's shares of the system total on six components —
military expenditure, military personnel, iron & steel production, primary energy
consumption, total population, urban population.

Shares are only meaningful if the input contains the whole system for that year.
A subset (e.g. "the five great powers of 1941") gives shares *within that subset* —
useful for comparison, but not the official CINC.
"""
from __future__ import annotations

import csv
from pathlib import Path

COW6 = ["milex", "milper", "irst", "pec", "tpop", "upop"]
COW_MISSING = {-9, -9.0}


def read_rows(path: str | Path, actor_col: str | None = None, year: int | None = None) -> tuple[dict, str]:
    """Read a CSV into {actor: {component: value}}. Accepts COW NMC files directly
    (actor = stateabb, filtered by year) or any CSV with an 'actor' column."""
    with open(path, newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        cols = reader.fieldnames or []
        actor_col = actor_col or next((c for c in ("actor", "stateabb", "country", "iso3") if c in cols), cols[0])
        rows: dict[str, dict] = {}
        for r in reader:
            if year is not None and "year" in r and r["year"] and int(float(r["year"])) != year:
                continue
            vals = {}
            for k, v in r.items():
                if k in (actor_col, "year", "ccode", "version") or v in (None, ""):
                    continue
                try:
                    x = float(v)
                except ValueError:
                    continue
                if x in COW_MISSING:
                    continue
                vals[k] = x
            rows[r[actor_col]] = vals
    return rows, actor_col


def composite_index(rows: dict[str, dict], components: list[str] | None = None,
                    weights: dict[str, float] | None = None) -> list[dict]:
    """Weighted mean of each actor's share of the column total, over the components
    it has data for. Returns rows sorted by index, with per-component shares."""
    components = components or COW6
    weights = weights or {c: 1.0 for c in components}
    totals = {c: sum(v[c] for v in rows.values() if c in v) for c in components}
    out = []
    for actor, vals in rows.items():
        shares, num, den, missing = {}, 0.0, 0.0, []
        for c in components:
            if c in vals and totals[c] > 0:
                shares[c] = vals[c] / totals[c]
                num += weights.get(c, 1.0) * shares[c]
                den += weights.get(c, 1.0)
            else:
                missing.append(c)
        out.append({"actor": actor, "index": num / den if den else None, "shares": shares,
                    "missing": missing, "reported_cinc": vals.get("cinc")})
    out.sort(key=lambda r: (r["index"] is None, -(r["index"] or 0)))
    return out
