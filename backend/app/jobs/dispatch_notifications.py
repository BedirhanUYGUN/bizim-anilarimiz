from __future__ import annotations

import argparse
from collections.abc import Sequence

from app.services.notifications import dispatch_pending_notifications
from app.services.store import get_store


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Dispatch pending push notifications.")
    parser.add_argument("--limit", type=int, default=50, help="Maximum number of notifications to dispatch.")
    args = parser.parse_args(list(argv) if argv is not None else None)

    dispatched = dispatch_pending_notifications(get_store(), limit=args.limit)
    print(f"Dispatched {dispatched} pending notifications.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
