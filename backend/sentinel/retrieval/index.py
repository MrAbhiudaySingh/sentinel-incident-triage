"""Hybrid retrieval: FAISS cosine similarity combined with BM25 keyword scoring."""

import hashlib
import logging
import math
import re
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from itertools import pairwise
from typing import Protocol

import faiss
import numpy as np

from .markdown import Chunk

log = logging.getLogger("sentinel.retrieval")
TOKEN = re.compile(r"[a-z0-9_]+")
STOP = frozenset("the a an and or of to in on for is are be with at by from this that it as if then".split())


def tokens(text: str) -> list[str]:
    return [t for t in TOKEN.findall(text.lower()) if t not in STOP and len(t) > 1]


class Embedder(Protocol):
    name: str

    def embed(self, texts: list[str]) -> np.ndarray: ...


class HashEmbedder:
    """Dependency-free lexical embedding (hashed unigrams and bigrams). Deterministic."""

    name = "hashing-512"

    def embed(self, texts: list[str]) -> np.ndarray:
        vectors = np.zeros((len(texts), 512), dtype="float32")
        for row, text in enumerate(texts):
            words = tokens(text)
            for term, count in Counter(words + [" ".join(p) for p in pairwise(words)]).items():
                digest = hashlib.blake2b(term.encode(), digest_size=8).digest()
                slot = int.from_bytes(digest[:4], "little") % 512
                vectors[row, slot] += (1 if digest[4] & 1 else -1) * (1 + math.log(count))
        faiss.normalize_L2(vectors)
        return vectors


class SentenceEmbedder:
    def __init__(self, model_name: str, local_only: bool):
        from sentence_transformers import SentenceTransformer

        self.name = model_name
        self._model = SentenceTransformer(model_name, device="cpu", local_files_only=local_only)

    def embed(self, texts: list[str]) -> np.ndarray:
        return np.asarray(self._model.encode(texts, normalize_embeddings=True, show_progress_bar=False),
                          dtype="float32")


def make_embedder(mode: str, model_name: str) -> Embedder:
    if mode == "hash":
        return HashEmbedder()
    try:
        return SentenceEmbedder(model_name, local_only=mode == "auto")
    except Exception as error:  # missing package, model or network
        if mode == "st":
            raise
        log.warning("Sentence Transformers unavailable (%s); using hashing embedder", type(error).__name__)
        return HashEmbedder()


@dataclass(frozen=True)
class Hit:
    chunk: Chunk
    score: float
    semantic: float
    keyword: float


# cache hooks: (embedder, [sha]) -> {sha: vector} and (embedder, {sha: vector}) -> None
CacheLoad = Callable[[str, list[str]], dict[str, np.ndarray]]
CacheSave = Callable[[str, dict[str, np.ndarray]], None]


class Index:
    def __init__(self, chunks: list[Chunk], embedder: Embedder,
                 load: CacheLoad | None = None, save: CacheSave | None = None):
        self.chunks = chunks
        self.embedder = embedder
        self.embedded = 0  # chunks that needed new embeddings (incremental indexing)
        self._faiss = None
        if not chunks:
            return
        keys = [c.sha256 for c in chunks]
        cached = load(embedder.name, keys) if load else {}
        missing = {k: c for k, c in zip(keys, chunks, strict=True) if k not in cached}
        if missing:
            vectors = embedder.embed([f"{c.section}\n{c.text}" for c in missing.values()])
            fresh = dict(zip(missing, vectors, strict=True))
            cached.update(fresh)
            self.embedded = len(fresh)
            if save:
                save(embedder.name, fresh)
        matrix = np.stack([cached[k] for k in keys]).astype("float32")
        self._faiss = faiss.IndexFlatIP(matrix.shape[1])
        self._faiss.add(matrix)
        self._terms = [Counter(tokens(f"{c.section} {c.text}")) for c in chunks]
        self._lengths = [sum(t.values()) for t in self._terms]
        self._average = sum(self._lengths) / len(chunks) or 1
        self._frequency = Counter(term for terms in self._terms for term in terms)

    def _bm25(self, query: list[str]) -> list[float]:
        total = len(self.chunks)
        scores = []
        for terms, length in zip(self._terms, self._lengths, strict=True):
            score = 0.0
            for term in set(query):
                if tf := terms.get(term):
                    idf = math.log(1 + (total - self._frequency[term] + 0.5) / (self._frequency[term] + 0.5))
                    score += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * length / self._average))
            scores.append(score)
        return scores

    def search(self, query: str, limit: int = 12) -> list[Hit]:
        if self._faiss is None:
            return []
        similarity, ids = self._faiss.search(self.embedder.embed([query]), len(self.chunks))
        semantic = {int(i): max(float(s), 0.0) for s, i in zip(similarity[0], ids[0], strict=True)}
        keyword = self._bm25(tokens(query))
        peak = max(keyword) or 1.0
        hits = [Hit(c, round(0.5 * semantic[i] + 0.5 * keyword[i] / peak, 4),
                    round(semantic[i], 4), round(keyword[i] / peak, 4))
                for i, c in enumerate(self.chunks)]
        hits.sort(key=lambda h: (-h.score, h.chunk.path, h.chunk.line_start))
        return hits[:limit]
