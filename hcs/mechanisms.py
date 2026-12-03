"""Distilled classics: mechanism cards linked to indicators (framework/mechanisms.yaml)."""
from __future__ import annotations

from dataclasses import dataclass, field
import re
from pathlib import Path

import yaml

from . import paths
from .indicators import Registry, load as load_registry

TYPES = {"mechanism", "method"}
CONFIDENCE = {"high", "medium", "low"}


@dataclass(frozen=True)
class Mechanism:
    id: str
    source: str
    type: str
    name: str
    locus: str
    statement: str
    quote: str | None = None
    signals: tuple = ()
    indicators: tuple = ()
    cases: tuple = ()
    counter: str | None = None
    confidence: str = "medium"


@dataclass
class Canon:
    version: str
    sources: dict
    mechanisms: dict = field(default_factory=dict)  # id -> Mechanism

    def filter(self, source: str | None = None, indicator: str | None = None,
               dim: str | None = None) -> list[Mechanism]:
        out = []
        for m in self.mechanisms.values():
            if source and m.source != source:
                continue
            if indicator and indicator not in m.indicators:
                continue
            if dim and not any(i.startswith(dim + ".") for i in m.indicators):
                continue
            out.append(m)
        return out

    def by_indicator(self) -> dict[str, list[str]]:
        idx: dict[str, list[str]] = {}
        for m in self.mechanisms.values():
            for i in m.indicators:
                idx.setdefault(i, []).append(m.id)
        return idx


def load(path: str | Path | None = None, reg: Registry | None = None) -> Canon:
    path = Path(path) if path else paths.repo_root() / "framework" / "mechanisms.yaml"
    data = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    reg = reg or load_registry()
    canon = Canon(version=str(data.get("version", "")), sources=data["sources"])
    for d in data["mechanisms"]:
        mid = d["id"]
        if mid in canon.mechanisms:
            raise ValueError(f"{mid}: 重复的机制 id")
        if d["source"] not in canon.sources:
            raise ValueError(f"{mid}: 未知来源 {d['source']}")
        if d.get("type", "mechanism") not in TYPES:
            raise ValueError(f"{mid}: type 必须是 {TYPES}")
        if d.get("confidence", "medium") not in CONFIDENCE:
            raise ValueError(f"{mid}: confidence 必须是 {CONFIDENCE}")
        for ind in d.get("indicators") or ():
            if ind not in reg.indicators:
                raise ValueError(f"{mid}: 指标 {ind} 不在注册表中")
        canon.mechanisms[mid] = Mechanism(
            id=mid, source=d["source"], type=d.get("type", "mechanism"), name=d["name"],
            locus=d.get("locus", ""), statement=d["statement"], quote=d.get("quote"),
            signals=tuple(d.get("signals") or ()), indicators=tuple(d.get("indicators") or ()),
            cases=tuple(d.get("cases") or ()), counter=d.get("counter"),
            confidence=d.get("confidence", "medium"),
        )
    return canon


def triggered(case, canon: Canon, min_value: int = 2) -> list[tuple[Mechanism, list[str]]]:
    """Mechanism cards whose indicators are scored >= min_value in a case."""
    hot = {k for k, s in case.scores.items() if isinstance(s, dict) and s.get("value", 0) >= min_value}
    out = []
    for m in canon.mechanisms.values():
        hit = [i for i in m.indicators if i in hot]
        if hit:
            out.append((m, hit))
    out.sort(key=lambda t: (-len(t[1]), t[0].id))
    return out


# --------------------------------------------------------------------------- markdown export
_CJK = "\u3000-\u303f\u4e00-\u9fff\uff00-\uffef「」"
_FOLD_SPACE = re.compile(f"(?<=[{_CJK}])\\s+(?=[{_CJK}])")


def _tidy(text: str) -> str:
    """YAML folded scalars join lines with a space; drop it between CJK characters."""
    return _FOLD_SPACE.sub("", text.strip())

def _card_md(m: Mechanism, reg: Registry) -> str:
    lines = [f"### {m.id} {m.name}", ""]
    if m.quote:
        lines += [f"> {m.quote}", ""]
    lines += [f"- **出处**：{m.locus}", f"- **类型**：{'方法提醒' if m.type == 'method' else '因果机制'}　**置信度**：{m.confidence}",
              f"- **机制**：{m.statement}"]
    if m.signals:
        lines.append(f"- **可观测信号**：{'；'.join(m.signals)}")
    if m.indicators:
        names = [f"`{i}` {reg.indicators[i].name}" for i in m.indicators]
        lines.append(f"- **对应指标**：{'、'.join(names)}")
    if m.cases:
        lines.append("- **案例**：")
        lines += [f"  - {c}" for c in m.cases]
    if m.counter:
        lines.append(f"- **边界 / 反例**：{m.counter}")
    return "\n".join(lines) + "\n"


def export_markdown(canon: Canon, outdir: str | Path, reg: Registry | None = None) -> list[Path]:
    reg = reg or load_registry()
    outdir = Path(outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    written = []
    header = "<!-- 由 framework/mechanisms.yaml 生成：hcs mechanisms --export-md framework/canon ；请勿手改 -->\n\n"
    for sid, src in canon.sources.items():
        cards = [m for m in canon.mechanisms.values() if m.source == sid]
        body = [header, f"# {src['title']}", "", f"**作者 / 来源**：{src['author']}　**证据等级**：{src['tier']}", "",
                "## 总纲", "", _tidy(src["worldview"]), "", "## 盲点", ""]
        body += [f"- {b}" for b in src.get("blind_spots") or []]
        body += ["", "## 在本工具中的用途", "", src.get("use_in_tool", ""), "", f"## 机制卡（{len(cards)}）", ""]
        body += [_card_md(m, reg) for m in cards]
        p = outdir / f"{sid}.md"
        p.write_text("\n".join(body), encoding="utf-8")
        written.append(p)

    # index with indicator x mechanism matrix
    idx = [header, "# 典籍蒸馏：索引", "",
           "不导入原文，而是把五类典籍的核心思想提炼为**机制卡**，每张卡映射到指标体系。",
           "评分时 `hcs case score` 会列出被触发的机制卡；也可以用 `hcs mechanisms --indicator <id>` 反查。", "",
           "| 来源 | 机制卡数 | 文件 |", "|---|---|---|"]
    for sid, src in canon.sources.items():
        n = sum(1 for m in canon.mechanisms.values() if m.source == sid)
        idx.append(f"| {src['title']} | {n} | [{sid}.md]({sid}.md) |")
    idx += ["", "## 指标 → 机制卡", "", "| 指标 | 名称 | 机制卡 |", "|---|---|---|"]
    by_ind = canon.by_indicator()
    for ind in reg.indicators.values():
        ids = by_ind.get(ind.id, [])
        idx.append(f"| `{ind.id}` | {ind.name} | {'、'.join(ids) if ids else '—'} |")
    idx += ["", "## 全部机制卡", "", "| id | 名称 | 来源 | 置信度 |", "|---|---|---|---|"]
    for m in canon.mechanisms.values():
        idx.append(f"| {m.id} | {m.name} | {canon.sources[m.source]['title']} | {m.confidence} |")
    p = outdir / "README.md"
    p.write_text("\n".join(idx) + "\n", encoding="utf-8")
    written.append(p)
    return written
