"""실거래 원장 저장소.

- data/trades/YYYY.csv.gz : 연도별 거래 원장 (계약년월 기준). 지나간 달은 바뀌지 않으므로
  한 번 수집하면 그대로 보관한다.
- data/fetch_log.csv      : (자치구, 년월)별 마지막 수집 시점. '확정' 여부 판단에 쓴다.

실거래 신고 기한은 계약 후 30일이고 이후 해제·정정 신고가 붙으므로, 해당 월이 끝나고
FINAL_AFTER_MONTHS 개월이 지난 뒤에 수집한 데이터만 '확정'으로 보고 다시 받지 않는다.
"""
from __future__ import annotations

import csv
import gzip
import io
from datetime import date
from pathlib import Path

from .api import FIELDS

ROOT = Path(__file__).resolve().parent.parent
TRADES_DIR = ROOT / "data" / "trades"
FETCH_LOG = ROOT / "data" / "fetch_log.csv"
FINAL_AFTER_MONTHS = 3
LOG_FIELDS = ["sgg_cd", "ym", "n", "fetched_at"]


def add_months(ym: str, k: int) -> str:
    y, m = int(ym[:4]), int(ym[4:])
    t = y * 12 + (m - 1) + k
    return f"{t // 12:04d}{t % 12 + 1:02d}"


def month_range(start: str, end: str) -> list[str]:
    out, ym = [], start
    while ym <= end:
        out.append(ym)
        ym = add_months(ym, 1)
    return out


def is_final(ym: str, fetched_at: str | None) -> bool:
    """fetched_at(YYYY-MM-DD) 시점에 해당 월(ym)이 이미 확정 상태였는가."""
    if not fetched_at:
        return False
    first_final = add_months(ym, FINAL_AFTER_MONTHS + 1)  # 월말 + N개월
    return fetched_at.replace("-", "")[:6] >= first_final


def load_log(path: Path = FETCH_LOG) -> dict[tuple[str, str], dict]:
    if not path.exists():
        return {}
    with path.open(newline="", encoding="utf-8") as f:
        return {(r["sgg_cd"], r["ym"]): r for r in csv.DictReader(f)}


def save_log(log: dict[tuple[str, str], dict], path: Path = FETCH_LOG) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, LOG_FIELDS)
        w.writeheader()
        for k in sorted(log):
            w.writerow({f_: log[k][f_] for f_ in LOG_FIELDS})


def year_file(year: str, base: Path = TRADES_DIR) -> Path:
    return base / f"{year}.csv.gz"


def read_year(year: str, base: Path = TRADES_DIR):
    p = year_file(year, base)
    if not p.exists():
        return
    with gzip.open(p, "rt", newline="", encoding="utf-8") as f:
        yield from csv.DictReader(f)


def iter_all(base: Path = TRADES_DIR):
    for p in sorted(base.glob("*.csv.gz")):
        yield from read_year(p.name[:4], base)


def _sort_key(r: dict):
    return (r["ym"], r["sgg_cd"], int(r["day"] or 0), r["dong"], r["apt_name"],
            r["area_m2"], r["floor"], r["price"])


def replace_months(batch: dict[tuple[str, str], list[dict]], base: Path = TRADES_DIR) -> None:
    """(자치구, 년월) 단위로 원장의 해당 구간을 새 수집분으로 교체한다."""
    by_year: dict[str, dict] = {}
    for key, rows in batch.items():
        by_year.setdefault(key[1][:4], {})[key] = rows
    base.mkdir(parents=True, exist_ok=True)
    for year, months in by_year.items():
        kept = [r for r in read_year(year, base) if (r["sgg_cd"], r["ym"]) not in months]
        for rows in months.values():
            kept.extend(rows)
        kept.sort(key=_sort_key)
        buf = io.StringIO()
        w = csv.DictWriter(buf, FIELDS, lineterminator="\n")
        w.writeheader()
        w.writerows({k: r.get(k, "") for k in FIELDS} for r in kept)
        tmp = year_file(year, base).with_suffix(".tmp")
        # mtime=0 → 내용이 같으면 바이트도 같아 git diff가 생기지 않는다.
        with open(tmp, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0, filename="") as gz:
            gz.write(buf.getvalue().encode("utf-8"))
        tmp.replace(year_file(year, base))


def today() -> str:
    return date.today().isoformat()
