"""Structural-demographic Political Stress Indicator (PSI).

    Ψ = MMP × EMP × SFD
    MMP (mass mobilisation potential) = w⁻¹ · urbanisation · youth share
    EMP (elite mobilisation potential) = ε⁻¹ · elite numbers
    SFD (state fiscal distress)       = debt/GDP · (1 − trust)

Structure follows Goldstone (1991) and Turchin (2013, Cliodynamics 4; 2016, Ages of
Discord). VERIFY: the exact operationalisation of each component (age band, which
elite-income measure, which trust series) should be checked against the original
texts before results are cited. Here every component is expressed relative to a
baseline year, so Ψ(baseline) = 1 and only relative movement is interpreted.

Input CSV columns (any subset; missing components are held at 1 and reported):
    year, relative_wage, urban_share, youth_share, elite_number, elite_income,
    debt_gdp, trust
"""
from __future__ import annotations

import csv
from pathlib import Path

FIELDS = ["relative_wage", "urban_share", "youth_share", "elite_number", "elite_income", "debt_gdp", "trust"]


def read_series(path: str | Path) -> list[dict]:
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = []
        for r in csv.DictReader(f):
            row = {"year": int(float(r["year"]))}
            for k in FIELDS:
                v = r.get(k)
                row[k] = float(v) if v not in (None, "") else None
            rows.append(row)
    return sorted(rows, key=lambda r: r["year"])


def _ratio(x, x0, invert=False):
    if x is None or x0 in (None, 0) or (invert and x == 0):
        return None
    r = x / x0
    return 1 / r if invert else r


def _prod(*xs):
    vals = [x for x in xs if x is not None]
    out = 1.0
    for x in vals:
        out *= x
    return out, len(vals)


def psi(rows: list[dict], baseline_year: int | None = None) -> list[dict]:
    if not rows:
        return []
    base = next((r for r in rows if r["year"] == baseline_year), rows[0])
    out = []
    for r in rows:
        mmp, n_m = _prod(_ratio(r["relative_wage"], base["relative_wage"], invert=True),
                         _ratio(r["urban_share"], base["urban_share"]),
                         _ratio(r["youth_share"], base["youth_share"]))
        emp, n_e = _prod(_ratio(r["elite_income"], base["elite_income"], invert=True),
                         _ratio(r["elite_number"], base["elite_number"]))
        distrust = None if r["trust"] is None else 1 - r["trust"]
        distrust0 = None if base["trust"] is None else 1 - base["trust"]
        sfd, n_s = _prod(_ratio(r["debt_gdp"], base["debt_gdp"]), _ratio(distrust, distrust0))
        out.append({"year": r["year"], "MMP": mmp, "EMP": emp, "SFD": sfd, "PSI": mmp * emp * sfd,
                    "components_used": n_m + n_e + n_s, "baseline": base["year"]})
    return out
