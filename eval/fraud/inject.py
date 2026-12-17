#!/usr/bin/env python3
"""Turns a month of real invoices into a stream of financing requests with fraud.

Every usable invoice is offered once by its seller: those are the honest
requests. A fixed random seed then picks invoices for each kind of fraud. The
same stream goes to the baselines and to the contract.

Usage: python3 eval/fraud/inject.py YYYYMM [--only N]
"""
import csv
import gzip
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "eval" / "data"))
from fetch_nfe import check_digit  # noqa: E402

SEED = 20261229
PER_KIND = 2_000
LENDERS = 10
"""Kinds that follow an honest sale of the same invoice."""
AFTER = ["sold_twice", "sold_after_part_payment", "raised_and_resold", "renumbered", "reissued"]
"""Kinds that stand alone."""
ALONE = ["raised_before_sale", "invented", "invented_valid_key", "collusion"]
FIELDS = ["id", "kind", "base", "date", "seller", "buyer", "key", "cents", "stated_cents", "lender"]


def with_number(key: str, number: int, code: int) -> str:
    """The same access key for another invoice number."""
    body = f"{key[:25]}{number:09d}{key[34]}{code:08d}"
    return f"{body}{check_digit(body)}"


def build(month: str, only: int | None = None) -> list[dict]:
    with gzip.open(ROOT / f"eval/data/nfe_{month}.csv.gz", "rt") as f:
        rows = [r for r in csv.DictReader(f) if int(r["value_cents"]) > 0]
    rng = random.Random(f"{SEED}:{month}")
    if only:
        rows = rng.sample(rows, only)
    rows.sort(key=lambda r: (r["date"], r["access_key"]))
    per_kind = min(PER_KIND, len(rows) // 12)
    picked = rng.sample(range(len(rows)), per_kind * (len(AFTER) + 1))
    fraud = {i: kind for n, kind in enumerate([*AFTER, "raised_before_sale"]) for i in picked[n * per_kind:(n + 1) * per_kind]}

    used = {(r["access_key"][6:20], int(r["access_key"][22:25]), int(r["access_key"][25:34])) for r in rows}

    def fresh(key: str) -> str:
        while True:
            number = rng.randint(1, 999_999_999)
            slot = (key[6:20], int(key[22:25]), number)
            if slot not in used:
                used.add(slot)
                return with_number(key, number, rng.randrange(10**8))

    stream = []

    def add(kind, base, r, key, cents, stated, lender):
        stream.append({
            "id": len(stream), "kind": kind, "base": base, "date": r["date"], "seller": r["access_key"][6:20],
            "buyer": r["buyer"], "key": key, "cents": cents, "stated_cents": stated, "lender": lender,
        })

    for base, r in enumerate(rows):
        key, cents, kind = r["access_key"], int(r["value_cents"]), fraud.get(base)
        lender = rng.randrange(LENDERS)
        raised = int(cents * rng.uniform(1.2, 3)) + 1
        if kind == "raised_before_sale":
            add(kind, base, r, key, cents, raised, lender)
            continue
        add("honest", base, r, key, cents, cents, lender)
        if kind:
            other = (lender + rng.randrange(1, LENDERS)) % LENDERS
            new = fresh(key) if kind in ("renumbered", "reissued") else key
            add(kind, base, r, new, cents, raised if kind == "raised_and_resold" else cents, other)

    # Sales that never happened, by sellers who also have real invoices.
    for kind in ALONE[1:]:
        for base in rng.sample(range(len(rows)), per_kind):
            r = rows[base]
            key = fresh(r["access_key"])
            if kind == "invented":
                # Someone who does not know the rule guesses the last digit.
                key = key[:43] + str(rng.randrange(10))
            # A copied amount would make the invention easy to spot.
            cents = int(int(r["value_cents"]) * rng.uniform(0.5, 2)) + 1
            add(kind, base, r, key, cents, cents, rng.randrange(LENDERS))
    # Requests arrive by date. An honest sale comes before a fraud built on it.
    stream.sort(key=lambda a: (a["date"], a["kind"] in ALONE[1:], a["id"]))
    for n, a in enumerate(stream):
        a["id"] = n
    return stream


if __name__ == "__main__":
    month = sys.argv[1]
    only = int(sys.argv[sys.argv.index("--only") + 1]) if "--only" in sys.argv else None
    stream = build(month, only)
    out = ROOT / "target" / "eval" / f"stream_{month}{'_smoke' if only else ''}.csv"
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="") as f:
        w = csv.DictWriter(f, FIELDS)
        w.writeheader()
        w.writerows(stream)
    print(f"{out.relative_to(ROOT)}: {len(stream)} requests")
