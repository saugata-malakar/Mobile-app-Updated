"""
DiabetesCare AI — Unified Production Database Engine (PostgreSQL + SQLite fallback).

Provides:
  - Thread-safe PostgreSQL connection pooling via psycopg2.pool.ThreadedConnectionPool
    when DATABASE_URL is configured (postgresql:// or postgres://).
  - Seamless local SQLite fallback (with WAL mode & busy timeout) when running tests
    or single-node local development without DATABASE_URL.
  - HybridRow mapping supporting both column-name (`row["col"]`), positional (`row[0]`),
    `dict(row)`, and `row.keys()` access uniformly across PostgreSQL and SQLite.
  - Deterministic SQL dialect translation (`?` -> `%s`, `INSERT OR IGNORE`, `INSERT OR REPLACE`,
    `BLOB` -> `BYTEA`, `LIKE` -> `ILIKE`) and schema column inspection.
"""

from __future__ import annotations

import os
import re
import sqlite3
import threading
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

try:
    import psycopg2
    import psycopg2.extras
    import psycopg2.pool

    HAS_PSYCOPG2 = True
except ImportError:  # pragma: no cover
    psycopg2 = None  # type: ignore[assignment]
    HAS_PSYCOPG2 = False


CONFLICT_TARGETS: Dict[str, Tuple[str, ...]] = {
    "workflow_rates": ("role",),
    "patients": ("patient_id",),
    "consultation_notes": ("note_id",),
    "workflow_media": ("filename",),
    "app_users": ("user_id",),
    "workflow_submissions": ("submission_id",),
    "workflow_photos": ("photo_id",),
    "workflow_reports": ("report_id",),
    "workflow_payments": ("payment_id",),
}

_POOL_LOCK = threading.Lock()
_PG_POOLS: Dict[str, Any] = {}


def normalize_pg_url(url: str) -> str:
    clean = (url or "").strip()
    if clean.startswith("postgres://"):
        return "postgresql://" + clean[len("postgres://") :]
    return clean


def is_postgres_target(target: Optional[str]) -> bool:
    if not target:
        return False
    low = target.strip().lower()
    return low.startswith("postgresql://") or low.startswith("postgres://")


def _read_database_url_from_dotenv() -> str:
    """Read DATABASE_URL from workspace .env / .env.local files without mutating secrets to logs."""
    repo_root = Path(__file__).resolve().parents[2]
    candidates = (
        repo_root / ".env",
        repo_root / ".env.local",
        repo_root / "doctor-dashboard" / ".env.local",
        repo_root / "doctor-dashboard" / ".env",
    )
    for env_path in candidates:
        if not env_path.is_file():
            continue
        try:
            for raw_line in env_path.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                if k.strip() == "DATABASE_URL":
                    val = v.strip().strip('"').strip("'")
                    if val:
                        return normalize_pg_url(val)
        except OSError:
            continue
    return ""


def get_configured_database_url() -> str:
    env_val = normalize_pg_url(os.getenv("DATABASE_URL", ""))
    if env_val:
        return env_val
    return _read_database_url_from_dotenv()


class HybridRow(dict):
    """Dict subclass matching sqlite3.Row ergonomics: supports row['col'] and row[0]."""

    def __init__(self, items: Iterable[Tuple[str, Any]]):
        ordered = list(items)
        super().__init__(ordered)
        self._ordered_keys = [k for k, _ in ordered]

    def __getitem__(self, key: Any) -> Any:
        if isinstance(key, int):
            return super().__getitem__(self._ordered_keys[key])
        if isinstance(key, slice):
            return [super(HybridRow, self).__getitem__(k) for k in self._ordered_keys[key]]
        return super().__getitem__(key)


def _split_sql_segments(sql: str) -> List[Tuple[bool, str]]:
    """Split SQL into [(is_quoted_literal, text), ...] respecting single quotes ('...''...')."""
    segments: List[Tuple[bool, str]] = []
    buf: List[str] = []
    in_quote = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if in_quote:
            buf.append(ch)
            if ch == "'":
                if i + 1 < n and sql[i + 1] == "'":
                    buf.append("'")
                    i += 2
                    continue
                segments.append((True, "".join(buf)))
                buf = []
                in_quote = False
        else:
            if ch == "'":
                if buf:
                    segments.append((False, "".join(buf)))
                    buf = []
                buf.append(ch)
                in_quote = True
            else:
                buf.append(ch)
        i += 1
    if buf:
        segments.append((in_quote, "".join(buf)))
    return segments


_INSERT_OR_IGNORE_RE = re.compile(r"^\s*INSERT\s+OR\s+IGNORE\s+INTO\b", re.IGNORECASE)
_INSERT_OR_REPLACE_RE = re.compile(
    r"^\s*INSERT\s+OR\s+REPLACE\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)\s*VALUES\b",
    re.IGNORECASE | re.DOTALL,
)


def translate_sql_for_postgres(sql: str) -> str:
    """Translate this app's SQLite-compatible SQL queries into PostgreSQL SQL."""
    work = sql.strip()
    trailing_semi = ""
    if work.endswith(";"):
        work = work[:-1].rstrip()
        trailing_semi = ";"

    # Handle INSERT OR IGNORE -> INSERT ... ON CONFLICT DO NOTHING
    add_conflict_nothing = False
    if _INSERT_OR_IGNORE_RE.match(work):
        work = _INSERT_OR_IGNORE_RE.sub("INSERT INTO", work, count=1)
        add_conflict_nothing = True

    # Handle INSERT OR REPLACE -> INSERT ... ON CONFLICT (<pk>) DO UPDATE SET ...
    add_conflict_update = ""
    replace_match = _INSERT_OR_REPLACE_RE.match(work)
    if replace_match:
        table_name = replace_match.group(1)
        cols = [c.strip() for c in replace_match.group(2).split(",") if c.strip()]
        pk_cols = CONFLICT_TARGETS.get(table_name.lower(), (cols[0],))
        non_pk = [c for c in cols if c not in pk_cols]
        work = re.sub(
            r"^\s*INSERT\s+OR\s+REPLACE\s+INTO\b",
            "INSERT INTO",
            work,
            count=1,
            flags=re.IGNORECASE,
        )
        pk_list = ", ".join(pk_cols)
        if non_pk:
            assignments = ", ".join(f"{c} = EXCLUDED.{c}" for c in non_pk)
            add_conflict_update = f" ON CONFLICT ({pk_list}) DO UPDATE SET {assignments}"
        else:
            add_conflict_update = f" ON CONFLICT ({pk_list}) DO NOTHING"

    # Translate tokens outside string literals:
    # - Escape literal '%' -> '%%' when placeholders exist
    # - '?' -> '%s'
    # - '\bBLOB\b' -> 'BYTEA'
    # - '\bLIKE\b' -> 'ILIKE'
    has_placeholders = "?" in work
    out_parts: List[str] = []
    for is_lit, seg in _split_sql_segments(work):
        if is_lit:
            out_parts.append(seg.replace("%", "%%") if has_placeholders else seg)
        else:
            s = seg
            if has_placeholders:
                s = s.replace("%", "%%")
            s = s.replace("?", "%s")
            s = re.sub(r"\bBLOB\b", "BYTEA", s)
            s = re.sub(r"\bLIKE\b", "ILIKE", s, flags=re.IGNORECASE)
            out_parts.append(s)

    translated = "".join(out_parts)
    if add_conflict_nothing and "ON CONFLICT" not in translated.upper():
        translated += " ON CONFLICT DO NOTHING"
    elif add_conflict_update and "ON CONFLICT" not in translated.upper():
        translated += add_conflict_update
    return translated + trailing_semi


class PostgresCompatCursor:
    """Cursor wrapper returning HybridRow objects so SQLite callers work seamlessly."""

    def __init__(self, raw_cursor: Any):
        self._cur = raw_cursor

    @property
    def rowcount(self) -> int:
        return self._cur.rowcount

    def _wrap_row(self, row: Any) -> Optional[HybridRow]:
        if row is None:
            return None
        if isinstance(row, HybridRow):
            return row
        if isinstance(row, dict):
            return HybridRow(row.items())
        if self._cur.description:
            names = [d[0] for d in self._cur.description]
            return HybridRow(zip(names, row))
        return HybridRow((f"col_{i}", v) for i, v in enumerate(row))

    def execute(self, sql: str, params: Sequence[Any] = ()) -> "PostgresCompatCursor":
        pg_sql = translate_sql_for_postgres(sql)
        if params:
            self._cur.execute(pg_sql, tuple(params))
        else:
            self._cur.execute(pg_sql)
        return self

    def executemany(self, sql: str, seq_of_params: Sequence[Sequence[Any]]) -> "PostgresCompatCursor":
        pg_sql = translate_sql_for_postgres(sql)
        self._cur.executemany(pg_sql, [tuple(p) for p in seq_of_params])
        return self

    def fetchone(self) -> Optional[HybridRow]:
        return self._wrap_row(self._cur.fetchone())

    def fetchall(self) -> List[HybridRow]:
        rows = self._cur.fetchall()
        return [w for r in rows if (w := self._wrap_row(r)) is not None]

    def close(self) -> None:
        self._cur.close()


class PostgresCompatConnection:
    """Pooled PostgreSQL connection exposing sqlite3.Connection-compatible methods."""

    is_postgres = True

    def __init__(self, pool: Any, raw_conn: Any):
        self._pool = pool
        self._conn = raw_conn
        self._closed = False

    def cursor(self) -> PostgresCompatCursor:
        return PostgresCompatCursor(
            self._conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        )

    def execute(self, sql: str, params: Sequence[Any] = ()) -> PostgresCompatCursor:
        cur = self.cursor()
        return cur.execute(sql, params)

    def executemany(self, sql: str, seq_of_params: Sequence[Sequence[Any]]) -> PostgresCompatCursor:
        cur = self.cursor()
        return cur.executemany(sql, seq_of_params)

    def commit(self) -> None:
        if not self._closed:
            self._conn.commit()

    def rollback(self) -> None:
        if not self._closed:
            self._conn.rollback()

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        try:
            if not getattr(self._conn, "closed", 1):
                # Ensure no aborted/uncommitted transaction leaks back into the pool
                try:
                    self._conn.rollback()
                except Exception:
                    pass
                self._pool.putconn(self._conn)
        except Exception:
            try:
                self._pool.putconn(self._conn, close=True)
            except Exception:
                pass


def _get_pg_pool(dsn: str) -> Any:
    if not HAS_PSYCOPG2:  # pragma: no cover
        raise RuntimeError(
            "psycopg2-binary is required when DATABASE_URL points to PostgreSQL."
        )
    norm_dsn = normalize_pg_url(dsn)
    with _POOL_LOCK:
        pool = _PG_POOLS.get(norm_dsn)
        if pool is None:
            minconn = max(1, int(os.getenv("POSTGRES_POOL_MIN", "2")))
            maxconn = max(minconn, int(os.getenv("POSTGRES_POOL_MAX", "20")))
            pool = psycopg2.pool.ThreadedConnectionPool(minconn, maxconn, dsn=norm_dsn)
            _PG_POOLS[norm_dsn] = pool
        return pool


def reset_pg_pools() -> None:
    """Close and clear all cached PostgreSQL pools (used in tests or graceful shutdown)."""
    with _POOL_LOCK:
        for pool in list(_PG_POOLS.values()):
            try:
                pool.closeall()
            except Exception:
                pass
        _PG_POOLS.clear()


def connect_target(target: str) -> Any:
    """Open either a pooled PostgreSQL connection or a SQLite connection for the target."""
    if is_postgres_target(target):
        pool = _get_pg_pool(target)
        raw_conn = pool.getconn()
        return PostgresCompatConnection(pool, raw_conn)

    conn = sqlite3.connect(target, check_same_thread=False, timeout=15.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA busy_timeout=5000")
    except Exception:
        pass
    return conn


def get_table_columns(conn: Any, table_name: str) -> Set[str]:
    """Return existing column names for `table_name` on PostgreSQL or SQLite."""
    if getattr(conn, "is_postgres", False):
        rows = conn.execute(
            """
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = ?
            """,
            (table_name.lower(),),
        ).fetchall()
        return {str(r[0]) for r in rows}

    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {str(r[1]) for r in rows}


def check_database_health(targets: List[str]) -> Dict[str, Any]:
    """Verify database reachability and return safe diagnostic metadata."""
    primary = targets[0] if targets else ""
    is_pg = is_postgres_target(primary)
    info: Dict[str, Any] = {
        "backend": "postgresql" if is_pg else "sqlite",
        "pooled": is_pg,
        "connected": False,
        "targets_count": len(targets),
    }
    if not primary:
        return info
    conn = None
    try:
        conn = connect_target(primary)
        conn.execute("SELECT 1").fetchone()
        info["connected"] = True
        if is_pg:
            info["pool_max"] = int(os.getenv("POSTGRES_POOL_MAX", "20"))
    except Exception as exc:
        info["error"] = str(exc)
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
    return info
