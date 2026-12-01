"""Corpus ingestion and retrieval with citations.

Storage: one SQLite file (default corpus/index.sqlite, git-ignored).
Search: FTS5 over pre-tokenised CJK bigrams, ranked by BM25. Traditional characters are
normalised to simplified (if OpenCC is installed) so 繁体 texts answer 简体 queries.
"""
from __future__ import annotations

import datetime as _dt
import json
import os
import sqlite3
from dataclasses import dataclass
from pathlib import Path

import yaml

from . import paths
from .textutil import chunk, has_t2s, is_cjk, normalize, read_text, split_sections, tokenize

SCHEMA = """
CREATE TABLE IF NOT EXISTS works (
    id TEXT PRIMARY KEY, title TEXT, author TEXT, tier TEXT, copyright TEXT,
    meta TEXT, source_file TEXT, ingested_at TEXT, n_sections INT, n_chunks INT
);
CREATE TABLE IF NOT EXISTS chunks (
    id INTEGER PRIMARY KEY, work_id TEXT, section TEXT, section_no INT, seq INT,
    text TEXT, norm TEXT
);
CREATE INDEX IF NOT EXISTS chunks_work ON chunks(work_id);
CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(tokens, tokenize='unicode61');
"""

VALID_TIERS = {"A", "B", "C", "D"}


def default_db() -> Path:
    return Path(os.environ.get("HCS_DB", paths.repo_root() / "corpus" / "index.sqlite"))


def connect(db: str | Path | None = None) -> sqlite3.Connection:
    db = Path(db) if db else default_db()
    db.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(db)
    con.executescript(SCHEMA)
    return con


# --------------------------------------------------------------------------- ingest
@dataclass
class WorkSpec:
    id: str
    title: str
    file: str
    tier: str = "B"
    copyright: str = "unknown"
    author: str = ""
    section_pattern: str | None = None
    chunk_size: int = 400
    meta: dict | None = None

    @classmethod
    def from_dict(cls, d: dict) -> "WorkSpec":
        known = {k: d[k] for k in cls.__dataclass_fields__ if k in d and k != "meta"}
        extra = {k: v for k, v in d.items() if k not in cls.__dataclass_fields__}
        return cls(**known, meta={**(d.get("meta") or {}), **extra})


def delete_work(con: sqlite3.Connection, work_id: str) -> None:
    ids = [r[0] for r in con.execute("SELECT id FROM chunks WHERE work_id=?", (work_id,))]
    if ids:
        con.executemany("DELETE FROM chunks_fts WHERE rowid=?", [(i,) for i in ids])
        con.execute("DELETE FROM chunks WHERE work_id=?", (work_id,))
    con.execute("DELETE FROM works WHERE id=?", (work_id,))


def ingest(spec: WorkSpec, db: str | Path | None = None, base_dir: Path | None = None) -> dict:
    if spec.tier not in VALID_TIERS:
        raise ValueError(f"tier 必须是 A/B/C/D 之一，收到 {spec.tier!r}")
    src = Path(spec.file)
    if not src.is_absolute():
        src = (base_dir or paths.repo_root()) / src
    if not src.exists():
        raise FileNotFoundError(f"找不到文件：{src}")

    text = read_text(src)
    sections = split_sections(text, spec.section_pattern)
    con = connect(db)
    with con:
        delete_work(con, spec.id)
        n_chunks = 0
        for s_no, (title, body) in enumerate(sections, start=1):
            for seq, piece in enumerate(chunk(body, size=spec.chunk_size), start=1):
                norm = normalize(piece)
                cur = con.execute(
                    "INSERT INTO chunks(work_id, section, section_no, seq, text, norm) VALUES (?,?,?,?,?,?)",
                    (spec.id, normalize(title), s_no, seq, piece, norm),
                )
                con.execute(
                    "INSERT INTO chunks_fts(rowid, tokens) VALUES (?, ?)",
                    (cur.lastrowid, " ".join(tokenize(norm))),
                )
                n_chunks += 1
        con.execute(
            "INSERT INTO works VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                spec.id, spec.title, spec.author, spec.tier, spec.copyright,
                json.dumps(spec.meta or {}, ensure_ascii=False), str(src),
                _dt.datetime.now().isoformat(timespec="seconds"), len(sections), n_chunks,
            ),
        )
    con.close()
    return {"id": spec.id, "sections": len(sections), "chunks": n_chunks, "chars": len(text),
            "t2s": has_t2s()}


def load_manifest(path: str | Path) -> list[WorkSpec]:
    data = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    return [WorkSpec.from_dict(w) for w in data.get("works") or []]


def list_works(db: str | Path | None = None) -> list[dict]:
    con = connect(db)
    cols = ["id", "title", "author", "tier", "copyright", "n_sections", "n_chunks", "ingested_at"]
    rows = con.execute(f"SELECT {', '.join(cols)} FROM works ORDER BY id").fetchall()
    con.close()
    return [dict(zip(cols, r)) for r in rows]


# --------------------------------------------------------------------------- search
@dataclass
class Hit:
    chunk_id: int
    work_id: str
    title: str
    tier: str
    section: str
    seq: int
    text: str
    score: float

    @property
    def citation(self) -> str:
        return f"[{self.title}·{self.section} #c{self.seq}] ({self.tier})"

    def snippet(self, terms: list[str], width: int = 70) -> str:
        norm = normalize(self.text)
        same_len = len(norm) == len(self.text)
        pos = min((norm.find(t) for t in terms if t and norm.find(t) != -1), default=0)
        lo, hi = max(0, pos - width), min(len(norm), pos + width)
        body = (self.text if same_len else norm)[lo:hi].replace("\n", " ")
        return ("…" if lo else "") + body + ("…" if hi < len(norm) else "")


def _build_match(terms: list[str]) -> tuple[str | None, list[str]]:
    """Return (FTS5 MATCH expression, single-character terms needing LIKE)."""
    phrases, singles = [], []
    for t in terms:
        toks = tokenize(t)
        if not toks:
            continue
        if len(toks) == 1 and len(toks[0]) == 1 and is_cjk(toks[0]):
            singles.append(toks[0])
        else:
            phrases.append('"' + " ".join(toks) + '"')
    return (" AND ".join(phrases) if phrases else None), singles


def search(query: str, work: str | None = None, k: int = 10, db: str | Path | None = None) -> tuple[list[Hit], list[str]]:
    terms = [normalize(t) for t in query.split()]
    match, singles = _build_match(terms)
    if not match and not singles:
        return [], terms
    con = connect(db)
    params: list = []
    if match:
        sql = ("SELECT c.id, c.work_id, w.title, w.tier, c.section, c.seq, c.text, bm25(chunks_fts) "
               "FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid JOIN works w ON w.id = c.work_id "
               "WHERE chunks_fts MATCH ?")
        params.append(match)
    else:
        sql = ("SELECT c.id, c.work_id, w.title, w.tier, c.section, c.seq, c.text, 0.0 "
               "FROM chunks c JOIN works w ON w.id = c.work_id WHERE 1=1")
    for s in singles:
        sql += " AND c.norm LIKE ?"
        params.append(f"%{s}%")
    if work:
        sql += " AND c.work_id = ?"
        params.append(work)
    sql += (" ORDER BY bm25(chunks_fts)" if match else " ORDER BY c.id") + " LIMIT ?"
    params.append(k)
    hits = [Hit(*row) for row in con.execute(sql, params)]
    con.close()
    return hits, terms
