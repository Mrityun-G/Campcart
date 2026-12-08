"""Minimal, dependency-free SQL migration runner.

Applies supabase/migrations/*.sql in filename order and records each in
public.schema_migrations with a checksum (edited migrations are refused).

  python -m app.db.migrate                 # target=local (plain Postgres)
  python -m app.db.migrate --target supabase

target=local   : first applies app/db/local_supabase_shim.sql, skips files marked
                 "-- @supabase-only" (e.g. storage buckets).
target=supabase: applies everything except the shim. (You can also use
                 `supabase db push`, which reads the same directory.)
"""
from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path

import psycopg

from app.config import REPO_DIR, get_settings

MIGRATIONS_DIR = REPO_DIR / "supabase" / "migrations"
SHIM = Path(__file__).with_name("local_supabase_shim.sql")


def _plain_url(url: str) -> str:
    return url.replace("postgresql+psycopg://", "postgresql://", 1)


def migration_files(target: str) -> list[Path]:
    files = sorted(MIGRATIONS_DIR.glob("*.sql"))
    if target == "local":
        files = [f for f in files if not f.read_text(encoding="utf-8").lstrip().startswith("-- @supabase-only")]
    return files


def apply_migrations(database_url: str, target: str = "local", verbose: bool = True) -> list[str]:
    applied: list[str] = []
    with psycopg.connect(_plain_url(database_url), autocommit=False) as conn:
        with conn.cursor() as cur:
            if target == "local":
                cur.execute(SHIM.read_text(encoding="utf-8"))
            cur.execute(
                """create table if not exists public.schema_migrations (
                     version text primary key,
                     checksum text not null,
                     applied_at timestamptz not null default now())"""
            )
            cur.execute("alter table public.schema_migrations enable row level security")
            conn.commit()
            cur.execute("select version, checksum from public.schema_migrations")
            done = dict(cur.fetchall())

        for path in migration_files(target):
            sql = path.read_text(encoding="utf-8")
            checksum = hashlib.sha256(sql.encode()).hexdigest()
            version = path.stem
            if version in done:
                if done[version] != checksum:
                    raise RuntimeError(
                        f"Migration {path.name} was modified after being applied. "
                        "Create a new migration instead of editing an applied one."
                    )
                continue
            with conn.cursor() as cur:
                cur.execute(sql)
                cur.execute(
                    "insert into public.schema_migrations (version, checksum) values (%s, %s)",
                    (version, checksum),
                )
            conn.commit()
            applied.append(path.name)
            if verbose:
                print(f"applied {path.name}")
    if verbose and not applied:
        print("database is up to date")
    return applied


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--target", choices=["local", "supabase"], default="local")
    parser.add_argument("--database-url", default=None)
    args = parser.parse_args(argv)
    url = args.database_url or get_settings().database_url
    if not url:
        print("DATABASE_URL is not set", file=sys.stderr)
        return 2
    apply_migrations(url, args.target)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
