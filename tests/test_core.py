from pathlib import Path

import pytest

from hcs import cases, corpus, indicators, power, sdt
from hcs.textutil import chunk, has_t2s, split_sections, tokenize

ROOT = Path(__file__).resolve().parent.parent

# Synthetic fixture in traditional characters (not a quotation from any work).
FIXTURE = """序言一行
卷第一
測試：遼餉加派，連年不止，民不堪命。邊軍欠餉，兵變屢起。
卷第二
測試：裁驛卒以節用，驛卒失業，流民日眾。
"""


# --------------------------------------------------------------------------- text
def test_tokenize_bigrams_and_latin():
    assert tokenize("辽饷加派 CINC 2026") == ["辽饷", "饷加", "加派", "cinc", "2026"]
    assert tokenize("饷") == ["饷"]


def test_split_sections_and_preface():
    secs = split_sections(FIXTURE, r"^(卷第.+)$")
    assert [s[0] for s in secs] == ["前言", "卷第一", "卷第二"]


def test_chunk_covers_text_with_overlap():
    text = "。".join(f"第{i}句内容" for i in range(200)) + "。"
    parts = chunk(text, size=100, overlap=20)
    assert len(parts) > 5
    assert all(len(p) <= 100 for p in parts)
    assert parts[0][-5:] in text and parts[-1].endswith("。")


# --------------------------------------------------------------------------- corpus
@pytest.fixture()
def db(tmp_path):
    src = tmp_path / "fixture.txt"
    src.write_text(FIXTURE, encoding="utf-8")
    dbp = tmp_path / "idx.sqlite"
    spec = corpus.WorkSpec(id="fx", title="测试集", file=str(src), tier="D", section_pattern=r"^(卷第.+)$")
    info = corpus.ingest(spec, db=dbp)
    assert info["sections"] == 3
    return dbp, spec


@pytest.mark.skipif(not has_t2s(), reason="OpenCC not installed")
def test_simplified_query_finds_traditional_text(db):
    dbp, _ = db
    hits, terms = corpus.search("辽饷", db=dbp)
    assert hits and hits[0].section == "卷第一"
    assert hits[0].citation == "[测试集·卷第一 #c1] (D)"
    hits, _ = corpus.search("裁驿 流民", db=dbp)
    assert len(hits) == 1 and hits[0].section == "卷第二"


def test_single_char_and_work_filter(db):
    dbp, _ = db
    hits, _ = corpus.search("餉", db=dbp)
    assert hits
    assert corpus.search("餉", work="nope", db=dbp)[0] == []


def test_reingest_replaces(db):
    dbp, spec = db
    corpus.ingest(spec, db=dbp)
    works = corpus.list_works(dbp)
    assert len(works) == 1 and works[0]["n_chunks"] == 3


def test_bad_tier_rejected(tmp_path):
    with pytest.raises(ValueError):
        corpus.ingest(corpus.WorkSpec(id="x", title="x", file="x", tier="Z"), db=tmp_path / "d.sqlite")


# --------------------------------------------------------------------------- registry & cases
def test_registry_shape():
    reg = indicators.load(ROOT / "framework" / "indicators.yaml")
    assert len(reg.indicators) == 30
    assert set(reg.by_dim()) == {f"D{i}" for i in range(1, 8)}


def test_seed_cases_validate():
    reg = indicators.load(ROOT / "framework" / "indicators.yaml")
    lib = cases.load_library(ROOT / "cases")
    assert len(lib) >= 5
    for c in lib:
        errors, _ = cases.validate(c, reg)
        assert not errors, (c.id, errors)


def _toy(cid, vals, conf="high"):
    return cases.Case(id=cid, name=cid, snapshot_year=2000, outcome={"type": "ongoing"},
                      scores={k: {"value": v, "confidence": conf} for k, v in vals.items()}, status="x")


def test_profile_is_confidence_weighted():
    reg = indicators.load(ROOT / "framework" / "indicators.yaml")
    c = cases.Case(id="t", name="t", snapshot_year=1, outcome={}, status="x", scores={
        "D1.arrears": {"value": 3, "confidence": "high"},
        "D1.debt_service": {"value": 0, "confidence": "low"}})
    p = cases.profile(c, reg)
    assert p["D1"]["score"] == pytest.approx(3 * 1.0 / 1.3)


def test_similarity_needs_three_dims_and_is_bounded():
    reg = indicators.load(ROOT / "framework" / "indicators.yaml")
    a = cases.profile(_toy("a", {"D1.arrears": 3, "D2.army_effectiveness": 3}), reg)
    b = cases.profile(_toy("b", {"D1.arrears": 0, "D2.army_effectiveness": 0}), reg)
    assert cases.similarity(a, b)[0] is None
    a = cases.profile(_toy("a", {"D1.arrears": 3, "D2.army_effectiveness": 3, "D3.succession": 3}), reg)
    b = cases.profile(_toy("b", {"D1.arrears": 0, "D2.army_effectiveness": 0, "D3.succession": 0}), reg)
    assert cases.similarity(a, b)[0] == pytest.approx(0.0)
    assert cases.similarity(a, a)[0] == pytest.approx(1.0)


def test_compare_excludes_self():
    lib = cases.load_library(ROOT / "cases")
    res = cases.compare(lib[0], lib)
    assert all(m["case"].id != lib[0].id for m in res["matches"])


# --------------------------------------------------------------------------- power & psi
def test_cinc_shares(tmp_path):
    f = tmp_path / "p.csv"
    f.write_text("actor,milex,milper,irst,pec,tpop,upop\nA,3,1,1,1,1,1\nB,1,1,1,1,1,1\n")
    rows, _ = power.read_rows(f)
    res = power.composite_index(rows)
    assert sum(r["index"] for r in res) == pytest.approx(1.0)
    assert res[0]["actor"] == "A" and res[0]["shares"]["milex"] == pytest.approx(0.75)


def test_cow_missing_and_year_filter(tmp_path):
    f = tmp_path / "nmc.csv"
    f.write_text("stateabb,ccode,year,milex,milper,irst,pec,tpop,upop,cinc\n"
                 "AAA,1,1941,10,-9,1,1,1,1,0.5\nBBB,2,1941,10,5,1,1,1,1,0.5\nAAA,1,1942,99,99,99,99,99,99,0.9\n")
    rows, col = power.read_rows(f, year=1941)
    assert col == "stateabb" and set(rows) == {"AAA", "BBB"}
    res = {r["actor"]: r for r in power.composite_index(rows)}
    assert res["AAA"]["missing"] == ["milper"]


def test_psi_baseline_and_scaling(tmp_path):
    f = tmp_path / "s.csv"
    f.write_text("year,relative_wage,urban_share,youth_share,elite_number,elite_income,debt_gdp,trust\n"
                 "1960,1,0.5,0.2,1,1,0.4,0.6\n1990,0.5,0.5,0.2,1,1,0.8,0.6\n")
    res = sdt.psi(sdt.read_series(f), 1960)
    assert res[0]["PSI"] == pytest.approx(1.0)
    assert res[1]["MMP"] == pytest.approx(2.0) and res[1]["SFD"] == pytest.approx(2.0)
    assert res[1]["PSI"] == pytest.approx(4.0)


# --------------------------------------------------------------------------- canon (mechanism cards)
from hcs import mechanisms  # noqa: E402


def _canon():
    reg = indicators.load(ROOT / "framework" / "indicators.yaml")
    return mechanisms.load(ROOT / "framework" / "mechanisms.yaml", reg=reg), reg


def test_canon_loads_and_references_valid_indicators():
    canon, reg = _canon()
    assert set(canon.sources) == {"shiji", "zztj", "world_wars", "religion", "technology"}
    assert len(canon.mechanisms) >= 35
    for m in canon.mechanisms.values():
        assert all(i in reg.indicators for i in m.indicators)
        if m.type == "mechanism":
            assert m.indicators, f"{m.id} has no indicator mapping"
            assert m.counter, f"{m.id} lacks a boundary / counter-example"


def test_triggered_mechanisms_for_seed_case():
    canon, _ = _canon()
    ming = cases.load_case(ROOT / "cases" / "ming-late-1630.yaml")
    ids = {m.id for m, _ in mechanisms.triggered(ming, canon)}
    assert {"SJ-04", "RL-02"} <= ids


def test_canon_docs_in_sync(tmp_path):
    canon, reg = _canon()
    for p in mechanisms.export_markdown(canon, tmp_path, reg):
        committed = ROOT / "framework" / "canon" / p.name
        assert committed.read_text(encoding="utf-8") == p.read_text(encoding="utf-8"), \
            f"{p.name} 过期：运行 hcs mechanisms --export-md framework/canon"
