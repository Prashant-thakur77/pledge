#!/usr/bin/env python3
"""Compares two kinds of existing register with the contract on one stream.

B1  A lien search by company name. It shows that another financier has a claim
    on the seller, not on which invoice. The financier declines from a certain
    number of claims on.
B2  A register of invoice fingerprints: a hash of seller, buyer, number, date and
    amount. `B2 exact` matches all five. `B2 number` matches seller and number
    only. `B2 similar` also stops invoices between the same two companies with
    nearly the same amount and date.

Both believe the document they are given, because the model covers the register
alone. A service that also asks the tax office about every document would stop
the invented and altered ones.

The limits of B1 and B2 similar are chosen on the first month. The second month is
only scored.

Usage: python3 eval/fraud/score.py TUNE [TEST]   (for example 202401 202402)
"""
import bisect
import csv
import json
import math
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(Path(__file__).parent))
from inject import AFTER, ALONE, LENDERS, PER_KIND, SEED  # noqa: E402

KINDS = AFTER + ALONE
NEVER = 10**9


def load(name):
    with (ROOT / f"target/eval/stream_{name}.csv").open() as f:
        stream = [
            {**r, "id": int(r["id"]), "base": int(r["base"]), "stated": int(r["stated_cents"]),
             "day": date.fromisoformat(r["date"]).toordinal(), "number": r["key"][22:34]}
            for r in csv.DictReader(f)
        ]
    contract = {"access_key": {}, "signed": {}}
    with (ROOT / f"target/eval/decisions_{name}.csv").open() as f:
        for r in csv.DictReader(f):
            contract[r["document"]][int(r["id"])] = r["error"]
    return stream, contract


def liens(stream):
    """For each request, how many claims other financiers already have."""
    total, by_lender, out = Counter(), Counter(), []
    for r in stream:
        out.append(total[r["seller"]] - by_lender[r["seller"], r["lender"]])
        # An honest sale creates a claim. Counting declined frauds as well would
        # help B1 with information that no register has.
        if r["kind"] == "honest":
            total[r["seller"]] += 1
            by_lender[r["seller"], r["lender"]] += 1
    return out


def exact(stream):
    seen, out = set(), []
    for r in stream:
        mark = (r["seller"], r["buyer"], r["number"], r["date"], r["stated"])
        out.append(mark in seen)
        seen.add(mark)
    return out


def similar(stream, percent, days):
    """Same two companies, an amount within `percent` and a date within `days`,
    but another number."""
    seen, out = defaultdict(list), []
    for r in stream:
        row, amount = seen[r["seller"], r["buyer"]], r["stated"]
        margin = amount * percent // 100
        start = bisect.bisect_left(row, (amount - margin,))
        hit = False
        for a, day, number in row[start:]:
            if a > amount + margin:
                break
            if abs(day - r["day"]) <= days and number != r["number"]:
                hit = True
                break
        out.append(hit)
        bisect.insort(row, (amount, r["day"], r["number"]))
    return out


def same_number(stream):
    seen, out = set(), []
    for r in stream:
        mark = (r["seller"], r["number"])
        out.append(mark in seen)
        seen.add(mark)
    return out


def both(a, b):
    return [x or y for x, y in zip(a, b)]


def interval(hits, n):
    """Wilson 95% interval, in percent."""
    if n == 0:
        return [0.0, 0.0]
    z, p = 1.96, hits / n
    middle, spread = p + z * z / (2 * n), z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    low, high = (middle - spread) / (1 + z * z / n), (middle + spread) / (1 + z * z / n)
    return [round(100 * max(low, 0), 2), round(100 * min(high, 1), 2)]


def score(stream, blocked):
    n, hits = Counter(r["kind"] for r in stream), Counter(r["kind"] for r, b in zip(stream, blocked) if b)
    fraud, caught = sum(n[k] for k in KINDS), sum(hits[k] for k in KINDS)
    return {
        "caught_percent": round(100 * caught / fraud, 2),
        "caught": caught, "missed": fraud - caught,
        "false_blocks": hits["honest"], "honest_passed": n["honest"] - hits["honest"],
        "false_block_percent": round(100 * hits["honest"] / n["honest"], 3),
        "false_block_interval": interval(hits["honest"], n["honest"]),
        "by_kind": {k: {"n": n[k], "caught": hits[k], "percent": round(100 * hits[k] / n[k], 1), "interval": interval(hits[k], n[k])}
                    for k in KINDS},
    }


def gain(s):
    """Share of frauds stopped minus share of honest requests stopped."""
    return s["caught_percent"] - s["false_block_percent"]


def tune(stream):
    held = liens(stream)
    b1 = max(([t for t in (1, 2, 3, 5, 10, 20, 50, 100)]), key=lambda t: gain(score(stream, [h >= t for h in held])))
    numbers = same_number(stream)
    grid = [(p, d) for p in (0, 1, 5) for d in (0, 1, 7, 30)]
    near = max(grid, key=lambda g: gain(score(stream, both(numbers, similar(stream, *g)))))
    return {"b1_claims": b1, "b2_percent": near[0], "b2_days": near[1]}


def evaluate(name, limits):
    stream, contract = load(name)
    refused = {d: [contract[d][r["id"]] != "" for r in stream] for d in contract}
    warn = similar(stream, 0, 0)
    systems = {
        "b1": [h >= limits["b1_claims"] for h in liens(stream)],
        "b2_exact": exact(stream),
        "b2_number": same_number(stream),
        "b2_similar": both(same_number(stream), similar(stream, limits["b2_percent"], limits["b2_days"])),
        "pledge_access_key": refused["access_key"],
        "pledge_signed": refused["signed"],
        # A warning for the financier. The contract does not act on it.
        "pledge_signed_with_warning": both(refused["signed"], warn),
        "pledge_access_key_with_warning": both(refused["access_key"], warn),
    }
    why = defaultdict(Counter)
    for r in stream:
        for d in contract:
            if contract[d][r["id"]]:
                why[f"{d}/{r['kind']}"][contract[d][r["id"]]] += 1
    return {
        "requests": len(stream), "honest": sum(r["kind"] == "honest" for r in stream),
        "systems": {k: score(stream, v) for k, v in systems.items()},
        "refusals": {k: dict(v) for k, v in sorted(why.items())},
    }


if __name__ == "__main__":
    names = sys.argv[1:]
    limits = tune(load(names[0])[0])
    result = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "seed": SEED, "frauds_per_kind": PER_KIND, "lenders": LENDERS,
        "limits_chosen_on": names[0], "limits": limits,
        "registry_wasm_sha256": __import__("hashlib").sha256((ROOT / "target/wasm32v1-none/release/pledge_registry.wasm").read_bytes()).hexdigest(),
        "months": {n: evaluate(n, limits) for n in names},
    }
    smoke = any("smoke" in n for n in names)
    path = ROOT / "eval" / "results" / ("fraud_smoke_local.json" if smoke else "fraud.json")
    path.write_text(json.dumps(result, indent=2) + "\n")
    for n, m in result["months"].items():
        print(f"\n{n}  {m['requests']} requests, limits {limits}")
        names_ = list(m["systems"])
        print(f"{'':26}" + "".join(f"{s.replace('pledge_', 'P ')[:17]:>18}" for s in names_))
        for k in KINDS:
            print(f"{k:26}" + "".join(f"{m['systems'][s]['by_kind'][k]['percent']:>17}%" for s in names_))
        print(f"{'false blocks':26}" + "".join(f"{m['systems'][s]['false_block_percent']:>17}%" for s in names_))
        # The contract's promise: honest sellers pass, and these frauds do not.
        signed = m["systems"]["pledge_signed"]
        broken = [k for k in KINDS if k not in ("reissued", "collusion") and signed["by_kind"][k]["caught"] != signed["by_kind"][k]["n"]]
        if broken or signed["false_blocks"] or m["systems"]["pledge_access_key"]["false_blocks"]:
            sys.exit(f"the contract missed {broken} or stopped an honest request")
