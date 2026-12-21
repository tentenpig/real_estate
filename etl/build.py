"""거래 원장 → 웹 페이지용 집계.

산출물
- web/data/seoul.json      : 서울 전체·자치구(연/월)·법정동(연) 집계
- web/data/complexes.json  : 단지별 연도 집계 + 최근 거래 (좌표가 있는 단지만)

지표
- ppy  : 3.3㎡(1평)당 가격의 중위값, 만원. 거래가 ÷ 전용면적 × 3.3058
- price: 거래가 중위값, 만원
- n    : 거래 건수 (해제 신고된 거래 제외)
면적대: small(전용 60㎡ 이하), mid(60~85㎡), large(85㎡ 초과)
"""
from __future__ import annotations

import argparse
import hashlib
import json
from collections import defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path
from statistics import median

from . import store
from . import kapt
from .geocode import complex_id, load_geo
from .regions import NEARBY, REGIONS, SEOUL_GU

PYEONG = 3.3058
OUT_DIR = store.ROOT / "web" / "data"
# 이보다 거래가 적은 칸은 중위값을 비운다 (표본 부족). 단지는 한 건이라도 실거래가를 보여 준다.
MIN_N = {"gu": 5, "dong": 3, "cx": 1, "ux": 1}
RECENT = 5


def band(area: float) -> str:
    return "small" if area <= 60 else ("mid" if area <= 85 else "large")


def summarize(ppys: list[float], prices: list[float], min_n: int = MIN_N["gu"]) -> dict:
    n = len(ppys)
    if n < min_n or n == 0:
        return {"n": n, "ppy": None, "price": None}
    return {"n": n, "ppy": round(median(ppys), 1), "price": round(median(prices))}


def trade_file(cid: str) -> str:
    """단지 거래 파일 이름 (web/data/cx/<이름>.json). 단지 id에는 한글·기호가 섞여 있어 해시를 쓴다."""
    return hashlib.sha1(cid.encode("utf-8")).hexdigest()[:12]


def build(rows, log: dict, geo: dict | None = None, kapt_rows: dict | None = None) -> tuple[dict, dict]:
    geo = geo or {}
    kidx = kapt.index(kapt_rows or {})
    # 원장은 연도 순으로 읽히므로 연도가 바뀔 때마다 요약하고 비워 메모리를 아낀다.
    # key: (level, id, period, band)
    acc: dict = defaultdict(lambda: ([], []))
    summ: dict = {}
    cur_year = None
    dong_meta: dict[str, dict] = {}
    cx_meta: dict[str, dict] = {}
    recent: dict[str, deque] = defaultdict(lambda: deque(maxlen=RECENT))
    # 단지 × 전용면적(1㎡ 단위)별 마지막 거래: 필터(전용면적, 최근 실거래가)용
    units: dict[str, dict[int, tuple[str, int]]] = defaultdict(dict)
    trades: dict[str, list] = defaultdict(list)  # 단지별 전체 거래 (상세 패널의 실거래 목록용)

    def flush():
        for k, (p, v) in acc.items():
            summ[k] = summarize(p, v, MIN_N[k[0]])
        acc.clear()

    for r in rows:
        if r["ym"][:4] != cur_year:
            flush()
            cur_year = r["ym"][:4]
        if r["cancel"] == "1" or r["sgg_cd"] not in REGIONS:
            continue
        try:
            area, price = float(r["area_m2"]), float(r["price"])
        except ValueError:
            continue
        if area <= 0:
            continue
        ppy = price / area * PYEONG
        ym, y, g = r["ym"], r["ym"][:4], r["sgg_cd"]
        dong = r["dong"].strip()
        dk = f"{g}|{dong}"
        cid = complex_id(g, dong, r["jibun"], r["apt_name"], r.get("apt_seq", ""))
        dong_meta[dk] = {"sgg": g, "name": dong}
        cx_meta[cid] = {"name": r["apt_name"].strip(), "sgg": g, "dong": dong, "build_year": r["build_year"]}
        ymd = f"{ym}{int(r['day'] or 0):02d}"
        recent[cid].append([ymd, round(area, 1), r["floor"], int(price)])
        trades[cid].append([ymd, round(area, 1), r["floor"], int(price)])
        u = units[cid]
        ak = round(area)
        if ak not in u or u[ak][0] <= ymd:
            u[ak] = (ymd, int(price))
        if r.get("jibun"):
            cx_meta[cid]["jibun"] = r["jibun"].strip()
        if r.get("road_name"):
            cx_meta[cid]["road"] = r["road_name"].strip()

        keys = [("gu", rg, p, b) for rg in ((g, "seoul") if g in SEOUL_GU else (g,)) for p in (ym, y) for b in ("all", band(area))]
        keys += [("dong", dk, y, "all"), ("cx", cid, y, "all"), ("ux", f"{cid}#{round(area)}", y, "all")]
        for k in keys:
            a = acc[k]
            a[0].append(ppy)
            a[1].append(price)
    flush()

    fetched = sorted({ym for (_, ym) in log})
    months = store.month_range(fetched[0], fetched[-1]) if fetched else []
    years = sorted({m[:4] for m in months})
    final = [ym for ym in months
             if all(store.is_final(ym, (log.get((g, ym)) or {}).get("fetched_at")) for g in SEOUL_GU)]
    complete_months = {ym for ym in months if all((g, ym) in log for g in SEOUL_GU)}
    empty = {"n": 0, "ppy": None, "price": None}

    def series(level, rid, periods, b="all"):
        return [summ.get((level, rid, p, b), empty) for p in periods]

    regions = {}
    for code, name in {"seoul": "서울 전체", **REGIONS}.items():
        mon = series("gu", code, months)
        regions[code] = {
            "name": name,
            **({"group": "nearby"} if code in NEARBY else {}),
            "yearly": series("gu", code, years),
            "monthly": [s["ppy"] for s in mon],
            "monthly_n": [s["n"] for s in mon],
            "bands": {b: [s["ppy"] for s in series("gu", code, years, b)] for b in ("small", "mid", "large")},
        }

    # 단지 좌표 → 단지 목록, 법정동 중심점(거래량 가중 평균)
    items = []
    unit_series: dict[str, list] = {}
    trade_lists: dict[str, list] = {}
    dong_xy: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])
    no_geo = 0
    for cid, m in cx_meta.items():
        gp = geo.get(cid)
        if not gp or not gp.get("lat"):
            no_geo += 1
            continue
        lat, lng = float(gp["lat"]), float(gp["lng"])
        ys = series("cx", cid, years)
        w = sum(s["n"] for s in ys)
        acc_xy = dong_xy[f"{m['sgg']}|{m['dong']}"]
        acc_xy[0] += lat * w
        acc_xy[1] += lng * w
        acc_xy[2] += w
        items.append({
            "id": cid, "name": m["name"], "sgg": m["sgg"], "dong": m["dong"], "jibun": m.get("jibun", ""),
            "lat": round(lat, 6), "lng": round(lng, 6),
            "build_year": int(m["build_year"]) if m["build_year"].isdigit() else None,
            "ppy": [s["ppy"] for s in ys], "n": [s["n"] for s in ys],
            "recent": list(recent[cid])[::-1],
            "units": [[a, p, d] for a, (d, p) in sorted(units[cid].items())],
            "tf": trade_file(cid),
        })
        # 면적별 연간 중위가: 처음~마지막 거래 연도만 [면적, 시작 연도 위치, ppy[], n[]]
        ulist = []
        for a in sorted(units[cid]):
            us = series("ux", f"{cid}#{a}", years)
            idx = [i for i, x in enumerate(us) if x["n"]]
            if idx:
                lo, hi = idx[0], idx[-1] + 1
                ulist.append([a, lo, [x["ppy"] for x in us[lo:hi]], [x["n"] for x in us[lo:hi]]])
        unit_series[cid] = ulist
        trade_lists[trade_file(cid)] = sorted(trades[cid], reverse=True)
        k = kapt.match(kidx, m["sgg"], m["dong"], m.get("jibun", ""), m.get("road", ""), m["name"])
        if k and k.get("households", "").isdigit():
            items[-1]["hh"] = int(k["households"])
            if k.get("dongs", "").isdigit():
                items[-1]["bldg"] = int(k["dongs"])
    items.sort(key=lambda c: c["id"])

    dongs = {}
    for dk, m in sorted(dong_meta.items()):
        ys = series("dong", dk, years)
        xy = dong_xy.get(dk)
        dongs[dk] = {
            **m,
            "lat": round(xy[0] / xy[2], 6) if xy and xy[2] else None,
            "lng": round(xy[1] / xy[2], 6) if xy and xy[2] else None,
            "ppy": [s["ppy"] for s in ys], "n": [s["n"] for s in ys],
        }

    months_in_year = {y: sum(1 for m in complete_months if m[:4] == y) for y in years}
    meta = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "국토교통부 아파트 매매 실거래가 공개 API (data.go.kr)",
        "unit": {"ppy": "만원/3.3㎡", "price": "만원"},
        "first_month": months[0] if months else None,
        "last_month": months[-1] if months else None,
        "last_final_month": final[-1] if final else None,
        "months_in_year": months_in_year,
        "complexes": len(cx_meta),
        "complexes_located": len(items),
        "complexes_households": sum(1 for c in items if "hh" in c),
    }
    seoul = {"meta": meta, "years": years, "months": months, "regions": regions, "dongs": dongs}
    complexes = {"_units": {"years": years, "fields": ["area_m2", "first_year_index", "ppy", "n"], "items": unit_series},
                 "_trades": trade_lists,
                 "years": years, "fields": {"recent": ["yyyymmdd", "area_m2", "floor", "price"],
                                              "units": ["area_m2(1㎡ 단위)", "last_price", "last_yyyymmdd"]}, "items": items}
    return seoul, complexes


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out-dir", type=Path, default=OUT_DIR)
    args = ap.parse_args(argv)
    seoul, complexes = build(store.iter_all(), store.load_log(), load_geo(), kapt.load())
    args.out_dir.mkdir(parents=True, exist_ok=True)
    units = complexes.pop("_units")
    trades = complexes.pop("_trades")
    cx_dir = args.out_dir / "cx"
    cx_dir.mkdir(exist_ok=True)
    for f in cx_dir.glob("*.json"):
        if f.stem not in trades:
            f.unlink()
    fields = ["yyyymmdd", "area_m2", "floor", "price"]
    for key, rows in trades.items():
        text = json.dumps({"fields": fields, "trades": rows}, ensure_ascii=False, separators=(",", ":"))
        path = cx_dir / f"{key}.json"
        if not path.exists() or path.read_text("utf-8") != text:
            path.write_text(text, encoding="utf-8")
    for name, obj in (("seoul.json", seoul), ("complexes.json", complexes), ("units.json", units)):
        (args.out_dir / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    m = seoul["meta"]
    print(f"{args.out_dir} 작성: {m['first_month']}~{m['last_month']} (확정 {m['last_final_month']}), "
          f"단지 {m['complexes_located']}/{m['complexes']} 좌표 있음")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
