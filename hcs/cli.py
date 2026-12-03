"""hcs — 历史坐标系命令行工具.

    hcs indicators [--dim D1]
    hcs mechanisms [--source shiji] [--indicator D1.arrears] [--dim D2] [--id SJ-04]
    hcs mechanisms --export-md framework/canon
    hcs case validate <case.yaml>...
    hcs case score <case.yaml>
    hcs case compare <case.yaml> [--top 5] [--threshold 0.75]
    hcs ingest --manifest corpus/manifest.yaml [--only ID]
    hcs ingest <file> --id ID --title 标题 --tier B --copyright public-domain [--pattern REGEX]
    hcs works
    hcs search "关键词 [关键词…]" [--work ID] [-k 10]
    hcs power <csv> [--year 1941] [--components milex,irst,...] [--weights milex=2,...]
    hcs psi <csv> [--baseline 1960]

Add --json to any command for machine-readable output.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import __version__, cases as cases_mod, corpus, indicators, mechanisms, power, sdt
from .textutil import has_t2s


def _table(rows: list[list], headers: list[str]) -> str:
    def w(s):  # display width: CJK counts double
        return sum(2 if ord(ch) > 0x2E7F else 1 for ch in str(s))
    widths = [max(w(h), *(w(r[i]) for r in rows)) if rows else w(h) for i, h in enumerate(headers)]
    def line(cells):
        return "  ".join(str(c) + " " * (widths[i] - w(c)) for i, c in enumerate(cells)).rstrip()
    return "\n".join([line(headers), line(["-" * x for x in widths]), *(line(r) for r in rows)])


def _f(x, nd=2):
    return "—" if x is None else f"{x:.{nd}f}"


def _dump(obj):
    print(json.dumps(obj, ensure_ascii=False, indent=2, default=str))


# --------------------------------------------------------------------------- commands
def cmd_indicators(a):
    reg = indicators.load()
    items = [i for i in reg.indicators.values() if not a.dim or i.dim == a.dim]
    if a.json:
        return _dump([i.__dict__ for i in items])
    for dim, meta in reg.dimensions.items():
        group = [i for i in items if i.dim == dim]
        if not group:
            continue
        print(f"\n{dim} {meta['name']} —— {meta['question']}")
        for i in group:
            print(f"  {i.id:<28} {i.name}")
    print(f"\n共 {len(items)} 项指标（注册表 v{reg.version}）")


def cmd_mechanisms(a):
    reg = indicators.load()
    canon = mechanisms.load(reg=reg)
    if a.export_md:
        for p in mechanisms.export_markdown(canon, a.export_md, reg):
            print(f"✓ {p}")
        return
    items = [canon.mechanisms[a.id]] if a.id else canon.filter(a.source, a.indicator, a.dim)
    if a.json:
        return _dump([m.__dict__ for m in items])
    if a.id or len(items) <= 3:
        for m in items:
            src = canon.sources[m.source]["title"]
            print(f"{m.id} {m.name}（{src}，置信度 {m.confidence}）")
            if m.quote:
                print(f"  「{m.quote}」")
            print(f"  出处：{m.locus}\n  机制：{m.statement}")
            if m.indicators:
                print(f"  指标：{', '.join(m.indicators)}")
            for c in m.cases:
                print(f"  案例：{c}")
            if m.counter:
                print(f"  边界：{m.counter}")
            print()
        return
    rows = [[m.id, m.name, canon.sources[m.source]["title"], m.confidence, ",".join(m.indicators) or "—"]
            for m in items]
    print(_table(rows, ["id", "机制", "来源", "置信度", "指标"]))
    print(f"\n共 {len(items)} 张机制卡。用 --id 查看详情。")


def cmd_case_validate(a):
    reg = indicators.load()
    bad = 0
    for p in a.files:
        c = cases_mod.load_case(p)
        errs, warns = cases_mod.validate(c, reg)
        print(f"{p}: {'OK' if not errs else 'ERROR'}")
        for e in errs:
            print(f"  ✗ {e}")
        for wmsg in warns:
            print(f"  ! {wmsg}")
        bad += bool(errs)
    return 1 if bad else 0


def cmd_case_score(a):
    reg = indicators.load()
    c = cases_mod.load_case(a.file)
    prof = cases_mod.profile(c, reg)
    hint = cases_mod.phase_hint(prof)
    trig = mechanisms.triggered(c, mechanisms.load(reg=reg))
    if a.json:
        return _dump({"id": c.id, "profile": prof, "phase_hint": hint,
                      "triggered_mechanisms": [{"id": m.id, "via": via} for m, via in trig]})
    print(f"{c.name}（快照 {c.snapshot_year}，状态 {c.status}）\n")
    rows = []
    for dim, meta in reg.dimensions.items():
        p = prof.get(dim)
        rows.append([dim, meta["name"], _f(p["score"]) if p else "—",
                     f"{p['n']}/{p['n_total']}" if p else f"0/{len(reg.by_dim()[dim])}",
                     _f(p["weight"]) if p else "—"])
    print(_table(rows, ["维度", "名称", "压力(0-3)", "覆盖", "平均置信"]))
    print(f"\n加权总压力：{_f(prof['_overall'])}    相位提示：{hint}")
    if c.outcome:
        yrs = c.years_to_outcome
        print(f"已知结局：{c.outcome.get('type')}（{c.outcome.get('year')}"
              f"{'，快照后 %d 年' % yrs if yrs is not None else ''}）")
    if trig:
        print("\n被触发的典籍机制（相关指标 ≥ 2）：")
        for m, via in trig[: a.top_mech]:
            print(f"  {m.id:<6} {m.name}  ← {', '.join(via)}")
        if len(trig) > a.top_mech:
            print(f"  ……另有 {len(trig) - a.top_mech} 张，加 --top-mech 查看")


def cmd_case_compare(a):
    reg = indicators.load()
    target = cases_mod.load_case(a.file)
    lib = cases_mod.load_library(a.library)
    res = cases_mod.compare(target, lib, reg, top=a.top, threshold=a.threshold)
    if a.json:
        return _dump({"target": target.id, "matches": [
            {"id": m["case"].id, "sim": m["sim"], "shared": m["shared"], "outcome": m["case"].outcome}
            for m in res["matches"]], "close_n": res["close_n"], "close_outcomes": res["close_outcomes"],
            "library_n": res["library_n"]})
    print(f"目标：{target.name}（快照 {target.snapshot_year}）  案例库 n={res['library_n']}\n")
    rows = [[m["case"].id, _f(m["sim"]), len(m["shared"]), m["case"].outcome.get("type", "?"),
             m["case"].years_to_outcome if m["case"].years_to_outcome is not None else "—"]
            for m in res["matches"]]
    print(_table(rows, ["案例", "相似度", "共享维度", "结局", "距结局(年)"]))
    print(f"\n相似度 ≥ {res['threshold']} 的案例 {res['close_n']} 个，结局分布：{res['close_outcomes'] or '无'}")
    print("⚠ 案例库样本很小，以上只是启发，不是基准率；请同时查看反例的机制差异。")


def cmd_ingest(a):
    if a.manifest:
        specs = corpus.load_manifest(a.manifest)
        if a.only:
            specs = [s for s in specs if s.id in set(a.only.split(","))]
        base = Path(a.manifest).resolve().parent.parent
    else:
        if not (a.file and a.id and a.title):
            sys.exit("需要 --manifest，或 <file> --id --title")
        specs = [corpus.WorkSpec(id=a.id, title=a.title, file=str(Path(a.file).resolve()), tier=a.tier,
                                 copyright=a.copyright, author=a.author or "", section_pattern=a.pattern)]
        base = None
    if not has_t2s():
        print("! 未安装 OpenCC：繁体文本将无法用简体检索（pip install -e \".[zh]\"）", file=sys.stderr)
    for s in specs:
        info = corpus.ingest(s, db=a.db, base_dir=base)
        print(f"✓ {s.id} {s.title}: {info['chars']:,} 字 → {info['sections']} 节 / {info['chunks']} 块")


def cmd_works(a):
    ws = corpus.list_works(a.db)
    if a.json:
        return _dump(ws)
    if not ws:
        return print("索引为空。先运行 hcs ingest。")
    print(_table([[w["id"], w["title"], w["tier"], w["copyright"], w["n_sections"], w["n_chunks"]] for w in ws],
                 ["id", "书名", "等级", "版权", "节", "块"]))


def cmd_search(a):
    hits, terms = corpus.search(a.query, work=a.work, k=a.k, db=a.db)
    if a.json:
        return _dump([{**h.__dict__, "citation": h.citation} for h in hits])
    if not hits:
        empty = not corpus.list_works(a.db)
        return print("索引为空，先运行 hcs ingest。" if empty else "无结果。")
    for i, h in enumerate(hits, 1):
        print(f"{i:>2}. {h.citation}\n    {h.snippet(terms)}\n")


def _parse_weights(s):
    if not s:
        return None
    return {k: float(v) for k, v in (kv.split("=") for kv in s.split(","))}


def cmd_power(a):
    rows, _ = power.read_rows(a.csv, year=a.year)
    comps = a.components.split(",") if a.components else power.COW6
    res = power.composite_index(rows, comps, _parse_weights(a.weights))
    if a.json:
        return _dump(res)
    std = comps == power.COW6 and not a.weights
    print(f"{'CINC（COW 六分量）' if std else '扩展实力指数（非标准，权重/分量自定义）'}，n={len(rows)}")
    print("注意：份额只相对于输入中的行；只有输入包含整个体系时才等于官方 CINC。\n")
    table = [[r["actor"], _f(r["index"], 4), *(_f(r["shares"].get(c), 3) for c in comps),
              ",".join(r["missing"]) or "—"] for r in res]
    print(_table(table, ["actor", "index", *comps, "缺失"]))


def cmd_psi(a):
    res = sdt.psi(sdt.read_series(a.csv), a.baseline)
    if a.json:
        return _dump(res)
    print(f"Ψ = MMP × EMP × SFD（相对基准年 {res[0]['baseline'] if res else '—'}；分量操作化需核对原文）\n")
    print(_table([[r["year"], _f(r["MMP"]), _f(r["EMP"]), _f(r["SFD"]), _f(r["PSI"]), r["components_used"]]
                  for r in res], ["year", "MMP", "EMP", "SFD", "PSI", "分量数"]))


# --------------------------------------------------------------------------- parser
def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="hcs", description="历史坐标系：量化现象，分析本质")
    p.add_argument("--version", action="version", version=f"hcs {__version__}")
    sub = p.add_subparsers(dest="cmd", required=True)

    def add(name, fn, **kw):
        sp = sub.add_parser(name, **kw)
        sp.add_argument("--json", action="store_true")
        sp.set_defaults(fn=fn)
        return sp

    sp = add("indicators", cmd_indicators, help="列出指标注册表")
    sp.add_argument("--dim")

    sp = add("mechanisms", cmd_mechanisms, help="典籍蒸馏的机制卡")
    sp.add_argument("--source", help="shiji / zztj / world_wars / religion / technology")
    sp.add_argument("--indicator")
    sp.add_argument("--dim")
    sp.add_argument("--id")
    sp.add_argument("--export-md", metavar="DIR", help="把机制卡导出为 Markdown")

    case = sub.add_parser("case", help="案例：校验、评分、类比")
    csub = case.add_subparsers(dest="case_cmd", required=True)
    for name, fn in (("validate", cmd_case_validate), ("score", cmd_case_score), ("compare", cmd_case_compare)):
        sp = csub.add_parser(name)
        sp.add_argument("--json", action="store_true")
        sp.set_defaults(fn=fn)
        if name == "validate":
            sp.add_argument("files", nargs="+")
        else:
            sp.add_argument("file")
        if name == "score":
            sp.add_argument("--top-mech", type=int, default=8)
        if name == "compare":
            sp.add_argument("--library", default=None)
            sp.add_argument("--top", type=int, default=5)
            sp.add_argument("--threshold", type=float, default=0.75)

    for name, fn, h in (("ingest", cmd_ingest, "导入典籍"), ("works", cmd_works, "列出已导入典籍"),
                        ("search", cmd_search, "检索原文（带出处）")):
        sp = add(name, fn, help=h)
        sp.add_argument("--db", default=None)
        if name == "ingest":
            sp.add_argument("file", nargs="?")
            sp.add_argument("--manifest")
            sp.add_argument("--only")
            sp.add_argument("--id")
            sp.add_argument("--title")
            sp.add_argument("--author")
            sp.add_argument("--tier", default="B", choices=sorted(corpus.VALID_TIERS))
            sp.add_argument("--copyright", default="unknown")
            sp.add_argument("--pattern", help="章节标题正则（行首匹配），如 '^(卷第.+)$'")
        if name == "search":
            sp.add_argument("query")
            sp.add_argument("--work")
            sp.add_argument("-k", type=int, default=10)

    sp = add("power", cmd_power, help="相对实力指数（CINC 及扩展）")
    sp.add_argument("csv")
    sp.add_argument("--year", type=int)
    sp.add_argument("--components")
    sp.add_argument("--weights")

    sp = add("psi", cmd_psi, help="结构-人口政治压力指数")
    sp.add_argument("csv")
    sp.add_argument("--baseline", type=int)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        rc = args.fn(args)
    except BrokenPipeError:  # e.g. `hcs search ... | head`
        sys.stderr.close()
        return 0
    return rc if isinstance(rc, int) else 0


if __name__ == "__main__":
    raise SystemExit(main())
