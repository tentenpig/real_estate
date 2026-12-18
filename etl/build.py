"""거래 원장 → 웹 페이지용 집계(web/data/seoul.json).

지표
- ppy  : 3.3㎡(1평)당 가격의 중위값, 만원. 거래가 ÷ 전용면적 × 3.3058
- price: 거래가 중위값, 만원
- n    : 거래 건수 (해제 신고된 거래 제외)
면적대: small(전용 60㎡ 이하), mid(60~85㎡), large(85㎡ 초과)
"""
from __future__ import annotations

import argparse
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from statistics import median

from . import store
from .regions import SEOUL_GU

PYEONG = 3.3058
OUT = store.ROOT / "web" / "data" / "seoul.json"
MIN_N = 5  # 이보다 거래가 적은 칸은 중위값을 비운다 (표본 부족)


def band(area: float) -> str:
    return "small" if area <= 60 else ("mid" if area <= 85 else "large")


def summarize(ppys: list[float], prices: list[float]) -> dict:
    n = len(ppys)
    if n < MIN_N:
        return {"n": n, "ppy": None, "price": None}
    return {"n": n, "ppy": round(median(ppys), 1), "price": round(median(prices))}


def build(rows, log: dict) -> dict:
    # key: (지역코드 or "seoul", 기간, 면적대 or "all") → ([평당가], [거래가])
    # 원장은 연도 순으로 읽히므로 연도가 바뀔 때마다 요약하고 비워 메모리를 아낀다.
    acc: dict = defaultdict(lambda: ([], []))
    summ: dict = {}
    cur_year = None

    def flush():
        for k, (p, v) in acc.items():
            summ[k] = summarize(p, v)
        acc.clear()

    for r in rows:
        if r["ym"][:4] != cur_year:
            flush()
            cur_year = r["ym"][:4]
        if r["cancel"] == "1" or r["sgg_cd"] not in SEOUL_GU:
            continue
        try:
            area, price = float(r["area_m2"]), float(r["price"])
        except ValueError:
            continue
        if area <= 0:
            continue
        ppy = price / area * PYEONG
        ym, y = r["ym"], r["ym"][:4]
        for region in (r["sgg_cd"], "seoul"):
            for b in ("all", band(area)):
                for period in (ym, y):
                    a = acc[(region, period, b)]
                    a[0].append(ppy)
                    a[1].append(price)
    flush()

    fetched = sorted({ym for (_, ym) in log})
    months = store.month_range(fetched[0], fetched[-1]) if fetched else []
    years = sorted({m[:4] for m in months})
    # 모든 구에 대해 확정된 마지막 월
    final = [ym for ym in months
             if all(store.is_final(ym, (log.get((g, ym)) or {}).get("fetched_at")) for g in SEOUL_GU)]
    complete_months = {ym for ym in months if all((g, ym) in log for g in SEOUL_GU)}

    def series(region: str, periods, b="all"):
        empty = {"n": 0, "ppy": None, "price": None}
        return [summ.get((region, p, b), empty) for p in periods]

    regions = {"seoul": "서울 전체", **SEOUL_GU}
    out_regions = {}
    for code, name in regions.items():
        out_regions[code] = {
            "name": name,
            "yearly": series(code, years),
            "monthly": [s["ppy"] for s in series(code, months)],
            "monthly_n": [s["n"] for s in series(code, months)],
            "bands": {b: [s["ppy"] for s in series(code, years, b)] for b in ("small", "mid", "large")},
        }

    # 연도별 수집 완료 월 수 (올해처럼 일부만 있는 해를 표시하기 위함)
    months_in_year = {y: sum(1 for m in complete_months if m[:4] == y) for y in years}
    return {
        "meta": {
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "source": "국토교통부 아파트 매매 실거래가 공개 API (data.go.kr)",
            "unit": {"ppy": "만원/3.3㎡", "price": "만원"},
            "first_month": months[0] if months else None,
            "last_month": months[-1] if months else None,
            "last_final_month": final[-1] if final else None,
            "months_in_year": months_in_year,
        },
        "years": years,
        "months": months,
        "regions": out_regions,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, default=OUT)
    args = ap.parse_args(argv)
    data = build(store.iter_all(), store.load_log())
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    m = data["meta"]
    print(f"{args.out} 작성: {m['first_month']}~{m['last_month']} (확정 {m['last_final_month']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
