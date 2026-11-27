"""Demo maintenance CLI: `python -m app.demo reset`."""

import argparse

from app.clock import make_clock
from app.config import get_settings
from app.db.connection import connect, init_schema
from app.demo.seed import reset_demo


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.demo")
    parser.add_argument("command", choices=["reset"])
    parser.parse_args()
    settings = get_settings()
    conn = connect(settings.db_path)
    try:
        init_schema(conn)
        reset_demo(conn, make_clock(settings))
    finally:
        conn.close()


if __name__ == "__main__":
    main()
