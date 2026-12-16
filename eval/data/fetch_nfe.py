#!/usr/bin/env python3
"""Downloads the Brazilian federal NF-e open data and removes every identifier.

Source: Portal da Transparencia, "Notas Fiscais", one file per month.

Issuer and buyer numbers are replaced with numbers derived from a secret key
that stays on this machine, and each access key is rebuilt around the new issuer
with a fresh random code and a correct check digit. State, month, series,
invoice number, date and value are kept, so the structure the contract checks is
real while the companies are not named.

Usage: python3 eval/data/fetch_nfe.py [YYYYMM ...]
"""
import csv
import gzip
import hashlib
import hmac
import io
import json
import secrets
import sys
import urllib.request
import zipfile
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

HERE = Path(__file__).resolve().parent
RAW = HERE / "raw" / "nfe"
URL = "https://dadosabertos-download.cgu.gov.br/PortalDaTransparencia/saida/nfe/{}_NFe.zip"
STATES = set("11 12 13 14 15 16 17 21 22 23 24 25 26 27 28 29 31 32 33 35 41 42 43 50 51 52 53".split())


def check_digit(digits: str) -> int:
    """Modulo 11, written from the NF-e manual independently of the contract."""
    weights = [2 + i % 8 for i in range(len(digits))][::-1]
    rest = sum(int(d) * w for d, w in zip(digits, weights)) % 11
    return 0 if rest in (0, 1) else 11 - rest


def is_valid(key: str) -> bool:
    return (
        len(key) == 44 and key.isascii() and key.isdigit() and key[:2] in STATES
        and 1 <= int(key[4:6]) <= 12 and key[20:22] == "55" and int(key[25:34]) > 0
        and check_digit(key[:43]) == int(key[43])
    )


def secret() -> bytes:
    path = RAW / "pseudonym.key"
    if not path.exists():
        path.write_text(secrets.token_hex(32))
        path.chmod(0o600)
    return bytes.fromhex(path.read_text())


def pseudonym(key: bytes, kind: str, value: str, digits: int) -> str:
    h = hmac.new(key, f"{kind}:{value}".encode(), hashlib.sha256).digest()
    return str(int.from_bytes(h, "big") % 10**digits).zfill(digits)


def month(name: str, key: bytes) -> dict:
    archive = RAW / f"{name}.zip"
    if not archive.exists():
        request = urllib.request.Request(URL.format(name), headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(request, timeout=300) as r:
            archive.write_bytes(r.read())
    with zipfile.ZipFile(archive) as z, z.open(f"{name}_NFe_NotaFiscal.csv") as f:
        rows = list(csv.DictReader(io.TextIOWrapper(f, "latin-1", newline=""), delimiter=";"))

    keys = [r["CHAVE DE ACESSO"] for r in rows]
    # Read by the contract check in contracts/registry/tests/real_keys.rs.
    (RAW / f"{name}_keys.txt").write_text("".join(f"{k} {int(is_valid(k))}\n" for k in keys))

    out, seen, total, issuers, buyers, skipped = [], set(), 0, set(), set(), 0
    for r in rows:
        chave = r["CHAVE DE ACESSO"]
        cents = int(Decimal(r["VALOR NOTA FISCAL"].replace(".", "").replace(",", ".")) * 100)
        total += cents
        issuers.add(r["CPF/CNPJ Emitente"])
        buyers.add(r["CNPJ DESTINATÁRIO"])
        if not is_valid(chave) or cents <= 0 or chave in seen:
            skipped += 1
            continue
        seen.add(chave)
        issuer = pseudonym(key, "issuer", chave[6:20], 14)
        body = chave[:6] + issuer + chave[20:35] + pseudonym(key, "code", chave, 8)
        date = datetime.strptime(r["DATA EMISSÃO"][:10], "%d/%m/%Y").date().isoformat()
        out.append((body + str(check_digit(body)), pseudonym(key, "buyer", r["CNPJ DESTINATÁRIO"], 14), date, cents))

    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(["access_key", "buyer", "date", "value_cents"])
    writer.writerows(out)
    target = HERE / f"nfe_{name}.csv.gz"
    target.write_bytes(gzip.compress(buffer.getvalue().encode(), 9, mtime=0))
    return {
        "source": URL.format(name),
        "source_sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
        "invoices": len(rows),
        "total_brl": total / 100,
        "issuers": len(issuers),
        "buyers": len(buyers),
        "valid_access_keys": sum(map(is_valid, keys)),
        "distinct_access_keys": len(set(keys)),
        "skipped": skipped,
        "usable_invoices": len(out),
        "file": target.name,
        "file_sha256": hashlib.sha256(target.read_bytes()).hexdigest(),
    }


if __name__ == "__main__":
    RAW.mkdir(parents=True, exist_ok=True)
    key = secret()
    result = {"generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "months": {}}
    for name in sys.argv[1:] or ["202401", "202402"]:
        result["months"][name] = month(name, key)
    path = HERE.parent / "results" / "dataset.json"
    path.write_text(json.dumps(result, indent=2) + "\n")
    print(path.read_text())
