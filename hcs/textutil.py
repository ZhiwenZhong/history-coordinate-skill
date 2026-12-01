"""Text utilities: reading files, CJK-aware tokenisation, section splitting and chunking."""
from __future__ import annotations

import html
import re
import shutil
import subprocess
import zipfile
from functools import lru_cache
from pathlib import Path

CJK_CLASS = "㐀-䶿一-鿿豈-﫿"
TOKEN_RE = re.compile(f"[{CJK_CLASS}]+|[A-Za-z0-9]+")
CJK_RE = re.compile(f"[{CJK_CLASS}]")
SENTENCE_END = "。！？；!?;\n"


def is_cjk(ch: str) -> bool:
    return bool(CJK_RE.fullmatch(ch))


# --------------------------------------------------------------------------- normalisation
@lru_cache(maxsize=1)
def _converter():
    try:
        from opencc import OpenCC  # type: ignore
    except ImportError:
        return None
    return OpenCC("t2s")


def has_t2s() -> bool:
    return _converter() is not None


def normalize(text: str) -> str:
    """Traditional -> simplified when OpenCC is installed; otherwise identity."""
    cc = _converter()
    return cc.convert(text) if cc else text


# --------------------------------------------------------------------------- tokenisation
def tokenize(text: str) -> list[str]:
    """CJK runs -> overlapping character bigrams (a lone character stays a unigram);
    Latin/digit runs -> lower-cased words. Classical Chinese has no word boundaries,
    and most key terms are two characters (辽饷, 裁驿), so bigrams are the right unit."""
    tokens: list[str] = []
    for m in TOKEN_RE.finditer(text):
        run = m.group()
        if is_cjk(run[0]):
            if len(run) == 1:
                tokens.append(run)
            else:
                tokens.extend(run[i : i + 2] for i in range(len(run) - 1))
        else:
            tokens.append(run.lower())
    return tokens


# --------------------------------------------------------------------------- readers
def _decode(raw: bytes) -> str:
    for enc in ("utf-8-sig", "gb18030", "big5"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _strip_html(s: str) -> str:
    s = re.sub(r"(?is)<(script|style).*?</\1>", "", s)
    s = re.sub(r"(?i)<br\s*/?>|</p>|</h[1-6]>|</div>|</li>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    return html.unescape(s)


def _read_epub(path: Path) -> str:
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        order: list[str] = []
        opf = next((n for n in names if n.endswith(".opf")), None)
        if opf:
            opf_text = z.read(opf).decode("utf-8", errors="replace")
            base = opf.rsplit("/", 1)[0] + "/" if "/" in opf else ""
            manifest = dict(re.findall(r'<item[^>]*?id="([^"]+)"[^>]*?href="([^"]+)"', opf_text))
            manifest.update({k: v for v, k in re.findall(r'<item[^>]*?href="([^"]+)"[^>]*?id="([^"]+)"', opf_text)})
            for idref in re.findall(r'<itemref[^>]*?idref="([^"]+)"', opf_text):
                if idref in manifest:
                    order.append(base + manifest[idref])
        if not order:
            order = sorted(n for n in names if n.endswith((".xhtml", ".html", ".htm")))
        parts = [_strip_html(z.read(n).decode("utf-8", errors="replace")) for n in order if n in names]
    return "\n".join(parts)


def _read_pdf(path: Path) -> str:
    exe = shutil.which("pdftotext")
    if not exe:
        raise RuntimeError("读取 PDF 需要 pdftotext（poppler）。macOS: brew install poppler")
    out = subprocess.run([exe, "-enc", "UTF-8", str(path), "-"], capture_output=True, check=True)
    return out.stdout.decode("utf-8", errors="replace")


def read_text(path: str | Path) -> str:
    path = Path(path)
    suffix = path.suffix.lower()
    if suffix in {".txt", ".md", ".text", ""}:
        return _decode(path.read_bytes())
    if suffix in {".html", ".htm", ".xhtml"}:
        return _strip_html(_decode(path.read_bytes()))
    if suffix == ".epub":
        return _read_epub(path)
    if suffix == ".pdf":
        return _read_pdf(path)
    raise ValueError(f"不支持的格式：{suffix}（支持 txt/md/html/epub/pdf）")


# --------------------------------------------------------------------------- splitting
def split_sections(text: str, pattern: str | None) -> list[tuple[str, str]]:
    """Split text into (heading, body) by a line-anchored regex. Text before the first
    heading becomes section '前言'. Without a pattern the whole text is one section."""
    if not pattern:
        return [("全文", text)]
    rx = re.compile(pattern, re.MULTILINE)
    matches = list(rx.finditer(text))
    if not matches:
        return [("全文", text)]
    sections: list[tuple[str, str]] = []
    head = text[: matches[0].start()].strip()
    if head:
        sections.append(("前言", head))
    for i, m in enumerate(matches):
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        title = (m.group(1) if m.groups() else m.group(0)).strip()
        body = text[m.end() : end].strip()
        if body:
            sections.append((title, body))
    return sections


def chunk(text: str, size: int = 400, overlap: int = 60) -> list[str]:
    """Greedy chunking that prefers sentence boundaries; consecutive chunks overlap
    by roughly `overlap` characters so a passage split across a boundary is still findable."""
    text = re.sub(r"[ \t　]+", " ", text).strip()
    if len(text) <= size:
        return [text] if text else []
    chunks: list[str] = []
    start = 0
    n = len(text)
    while start < n:
        end = min(start + size, n)
        if end < n:
            window = text[start + size // 2 : end]
            cut = max(window.rfind(c) for c in SENTENCE_END)
            if cut != -1:
                end = start + size // 2 + cut + 1
        piece = text[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= n:
            break
        start = max(end - overlap, start + 1)
    return chunks
