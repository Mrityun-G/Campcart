"""Start a local PostgreSQL 16 for development without Docker (uses the `pgserver` wheel).

    python scripts/devdb.py          # start (idempotent) and print DATABASE_URL
    python scripts/devdb.py --stop   # stop it

Data lives in backend/var/pgdata. For production use Supabase (or any managed Postgres).
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "var" / "pgdata"
DB_NAME = "campcart"


def main() -> int:
    try:
        import pgserver
        import psycopg
    except ImportError:
        print("Install dev dependencies first: pip install -r requirements-dev.txt", file=sys.stderr)
        return 1
    parser = argparse.ArgumentParser()
    parser.add_argument("--stop", action="store_true")
    args = parser.parse_args()
    DATA.mkdir(parents=True, exist_ok=True)
    srv = pgserver.get_server(str(DATA), cleanup_mode=None)
    if args.stop:
        srv.cleanup() if hasattr(srv, "cleanup") else None
        print("stopped")
        return 0
    base = srv.get_uri()
    with psycopg.connect(base, autocommit=True) as conn:
        if not conn.execute("select 1 from pg_database where datname = %s", (DB_NAME,)).fetchone():
            conn.execute(f'create database "{DB_NAME}"')
    url = base.rsplit("/", 1)[0] + f"/{DB_NAME}"
    print(url)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
