"""사전 예측 검증: 이슈가 시행되던 시점까지만 알고 했던 예측이 실제로 얼마나 맞았나.

예측 대상 (시행 직전 달 = 기준, k = -1)
- seoul : 서울 가격지수가 기준 달 대비 h개월 뒤 몇 % 변했나 (h = 3, 6, 12)
- gap   : 비교 집단이 있는 이슈에서, 영향 집단이 비교 집단보다 h개월 뒤 몇 %p 더(덜) 올랐나
          (이벤트 스터디 β_{h-1}, 시행 직전 달 기준)

비교하는 예측
- claude : etl/predictions.py 에 적어 둔 Claude의 예측. 쓸 때 `python -m etl.forecast context <id>`가
           보여 주는 '시행 직전까지의 지표'만 보고 썼다. 다만 Claude는 학습 데이터로 실제 결과를 이미
           봤을 수 있어서(학습 시점 이전 이슈), 그 이슈들의 결과는 '오염 가능'으로 따로 표시한다.
- trend  : 지식 없이 직전 12개월 추세를 그대로 이어 그린 기계적 기준선. 서울 지수는 직전 12개월
           log 지수의 기울기 × h, 격차는 시행 전 β에 맞춘 직선을 연장한 값.
- avg    : Claude와 추세 기준선의 단순 평균 (아무것도 맞추지 않은 비교용).
- calib  : 보정 모델. 실제 ≈ a·Claude + b·추세. (a, b)는 이슈마다 '그 이슈의 기준 달까지 결과가 확정된
           과거 예측'만으로 맞추므로 그 이슈의 결과는 보지 않는다(시점을 지킨 표본 외 검증). 과거 자료가
           적을 땐 반반(0.5, 0.5) 쪽으로 당긴다. Claude 예측 자체의 오염은 그대로 물려받는다.

채점은 목표 달이 '확정된 달'(신고 기한이 지난 달) 이내일 때만 한다. 그 뒤는 잠정값으로만 보여 준다.

산출물: web/data/forecast.json  (입력: web/data/analysis.json)
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from datetime import datetime, timezone

import numpy as np

from . import store
from .predictions import KNOWLEDGE_CUTOFF, PREDICTIONS

ANALYSIS = store.ROOT / "web" / "data" / "analysis.json"
OUT = store.ROOT / "web" / "data" / "forecast.json"
HORIZONS = (3, 6, 12)
FLAT = 1.0      # |변화| < 1%(p) 이면 '보합'으로 본다


def pct(logv: float | None) -> float | None:
    return None if logv is None else (math.exp(logv) - 1) * 100


def direction(v: float | None) -> str | None:
    if v is None:
        return None
    return "flat" if abs(v) < FLAT else ("up" if v > 0 else "down")


def _m(months: list[str], effective: str) -> int:
    return months.index(effective[:4] + effective[5:7])


# ---------------------------------------------------------------- 실제값과 기준선

def seoul_actual(a: dict, ev: dict, h: int) -> tuple[float | None, str]:
    """(기준 달 대비 h개월 뒤 % 변화, 'final'|'provisional'|'none')"""
    months, idx = a["months"], a["seoul"]["index"]
    m0 = _m(months, ev["effective"])
    base, tgt = m0 - 1, m0 - 1 + h
    if tgt >= len(months) or idx[tgt] is None or idx[base] is None:
        return None, "none"
    lf = a["meta"].get("last_final_month") or months[-1]
    status = "final" if months[tgt] <= lf else "provisional"
    return pct(idx[tgt] - idx[base]), status


def gap_actual(a: dict, ev: dict, h: int) -> tuple[float | None, str]:
    did = ev.get("did")
    if not did:
        return None, "none"
    k = h - 1
    if k not in did["k"]:
        return None, "none"
    months = a["months"]
    m0 = _m(months, ev["effective"])
    tgt = m0 + k
    lf = a["meta"].get("last_final_month") or months[-1]
    status = "final" if tgt < len(months) and months[tgt] <= lf else "provisional"
    # β는 log 차이. %p로 읽히도록 100배만 한다(작은 값에서 % 차이와 거의 같다).
    return did["beta"][did["k"].index(k)] * 100, status


def seoul_trend(a: dict, ev: dict, h: int) -> float | None:
    """직전 12개월(기준 달 포함) log 지수 기울기 × h."""
    months, idx = a["months"], a["seoul"]["index"]
    m0 = _m(months, ev["effective"])
    xs = [k for k in range(-12, 0) if m0 + k >= 0 and idx[m0 + k] is not None]
    if len(xs) < 6:
        return None
    slope = np.polyfit(xs, [idx[m0 + k] for k in xs], 1)[0]
    return pct(slope * h)


def gap_trend(ev: dict, h: int) -> float | None:
    """시행 전 β(k ≤ -2, 기준 k = -1 은 0)에 맞춘 직선을 k = h-1 까지 연장한 값 (기준 달 대비)."""
    did = ev.get("did")
    if not did:
        return None
    pts = [(k, b) for k, b in zip(did["k"], did["beta"]) if k <= -2] + [(-1, 0.0)]
    if len(pts) < 5:
        return None
    ks, bs = zip(*pts)
    c1, c0 = np.polyfit(ks, bs, 1)
    return ((c0 + c1 * (h - 1)) - (c0 + c1 * -1)) * 100


# ---------------------------------------------------------------- 예측 당시 정보

def context(a: dict, ev_id: str) -> dict:
    """시행 직전 달까지의 지표만 모은다. 예측을 쓸 때 이것만 본다. 시행일 이후 값은 넣지 않는다."""
    ev = next(e for e in a["events"] if e["id"] == ev_id)
    months, idx, vol = a["months"], a["seoul"]["index"], a["seoul"]["volume"]
    m0 = _m(months, ev["effective"])
    base = m0 - 1

    def chg(n):
        if base - n < 0 or idx[base] is None or idx[base - n] is None:
            return None
        return round(pct(idx[base] - idx[base - n]), 1)

    def vavg(lo, hi):
        xs = [vol[m] for m in range(max(lo, 0), hi + 1)]
        return round(sum(xs) / len(xs)) if xs else None

    out = {
        "id": ev["id"], "effective": ev["effective"], "announced": ev["announced"],
        "title": ev["title"], "desc": ev["desc"], "kind": ev["kind"], "design": ev["design"],
        "base_month": months[base],
        "seoul_change": {f"{n}m": chg(n) for n in (1, 3, 6, 12, 24, 36)},
        "volume_avg": {"last_6m": vavg(base - 5, base), "prev_6m": vavg(base - 11, base - 6),
                       "same_6m_year_before": vavg(base - 17, base - 12)},
        "seoul_index_last_24m": [
            {"month": months[m], "pct_vs_base": round(pct(idx[m] - idx[base]), 1)}
            for m in range(max(base - 23, 0), base + 1) if idx[m] is not None
        ],
        "earlier_events": [f'{e["effective"]} {e["title"]}' for e in a["events"]
                           if e["effective"] < ev["effective"]],
    }
    if ev["design"] == "did" and ev.get("did"):
        did = ev["did"]
        out["groups"] = {"treated": ev["treated_label"], "control": ev["control_label"]}
        out["pre_gap_pct"] = {f"k{k}": round(b * 100, 1) for k, b in zip(did["k"], did["beta"]) if k <= -2}
    return out


# ---------------------------------------------------------------- 채점

def _err(p, y):
    return None if p is None or y is None else p - y


METHODS = ("claude", "trend", "avg", "calib")
PRIOR = np.array([0.5, 0.5])   # 보정 모델의 출발점: Claude 예측과 추세 기준선을 반반
PRIOR_N = 6                    # 사전값의 무게 (가짜 관측 수). 과거 자료가 적을 땐 반반에 가깝게 둔다


def score(rows: list[dict]) -> dict:
    """채점 가능한(확정) 항목만으로 방법별 방향 적중률과 평균 절대 오차를 낸다."""
    out = {}
    for who in METHODS:
        hits, errs = [], []
        for r in rows:
            if r["status"] != "final" or r["actual"] is None or r.get(who) is None:
                continue
            hits.append(direction(r[who]) == direction(r["actual"]))
            errs.append(abs(r[who] - r["actual"]))
        out[who] = {
            "n": len(errs),
            "hit": None if not hits else round(sum(hits) / len(hits), 3),
            "mae": None if not errs else round(float(np.mean(errs)), 2),
        }
    both = [r for r in rows if r["status"] == "final" and r["actual"] is not None
            and r["claude"] is not None and r["trend"] is not None]
    out["claude_closer"] = int(sum(abs(r["claude"] - r["actual"]) < abs(r["trend"] - r["actual"]) for r in both))
    out["n_both"] = len(both)
    return out


def fit_blend(train: list[dict]) -> tuple[np.ndarray, int]:
    """실제 ≈ a·Claude + b·추세. (a, b)를 반반(PRIOR) 쪽으로 당기는 능형 회귀로 맞춘다.
    사전값의 무게는 가짜 관측 PRIOR_N개 분량(입력값 크기에 맞춰 환산)이다."""
    if not train:
        return PRIOR.copy(), 0
    X = np.array([[r["claude"], r["trend"]] for r in train])
    y = np.array([r["actual"] for r in train])
    lam = PRIOR_N * float(np.mean(X ** 2))
    coef = np.linalg.solve(X.T @ X + lam * np.eye(2), X.T @ y + lam * PRIOR)
    return coef, len(train)


def calibrate(rows: list[dict], events: list[dict]) -> None:
    """이슈마다, 그 이슈의 기준 달까지 결과가 확정돼 있던 과거 예측만으로 보정 모델을 맞춰 적용한다.
    (이슈 i를 보정할 때 이슈 i 이후에야 알 수 있는 결과는 쓰지 않는다: 시점을 지킨 표본 외 검증)"""
    for e in events:
        e["calib"] = {}
        for target in ("seoul", "gap"):
            mine = [r for r in rows if r["id"] == e["id"] and r["target"] == target]
            if not mine:
                continue
            train = [r for r in rows if r["target"] == target and r["effective"] < e["effective"]
                     and r["status"] == "final" and r["tm"] <= e["base_m"]
                     and None not in (r["actual"], r["claude"], r["trend"])]
            coef, n = fit_blend(train)
            e["calib"][target] = {"a": round(float(coef[0]), 3), "b": round(float(coef[1]), 3), "n": n}
            for r in mine:
                if r["claude"] is None or r["trend"] is None:
                    continue
                r["avg"] = round((r["claude"] + r["trend"]) / 2, 2)
                r["calib"] = round(float(coef[0] * r["claude"] + coef[1] * r["trend"]), 2)


def build(a: dict) -> dict:
    by_id = {e["id"]: e for e in a["events"]}
    months = a["months"]
    events, rows = [], []
    for p in PREDICTIONS:
        ev = by_id.get(p["id"])
        if ev is None:
            continue
        blind = ev["effective"] > KNOWLEDGE_CUTOFF
        m0 = _m(months, ev["effective"])
        e = {k: ev[k] for k in ("id", "effective", "title", "kind", "design")}
        e["blind"] = blind
        e["reasoning"] = p["reasoning"]
        e["confidence"] = p.get("confidence")
        e["base_m"] = m0 - 1
        if ev["design"] == "did":
            e["treated_label"], e["control_label"] = ev["treated_label"], ev["control_label"]
        e["targets"] = []
        for target in ("seoul", "gap"):
            pred = p.get(target)
            if not pred:
                continue
            for h in HORIZONS:
                if target == "seoul":
                    act, st = seoul_actual(a, ev, h)
                    base = seoul_trend(a, ev, h)
                else:
                    act, st = gap_actual(a, ev, h)
                    base = gap_trend(ev, h)
                c = pred.get(h)
                r = {
                    "target": target, "h": h,
                    "claude": None if c is None else round(c, 2),
                    "trend": None if base is None else round(base, 2),
                    "avg": None, "calib": None,
                    "actual": None if act is None else round(act, 2),
                    "status": st,
                }
                e["targets"].append(r)
                # 같은 dict를 공유해 보정값이 이슈 쪽에도 들어가게 한다
                r.update({"id": ev["id"], "blind": blind, "effective": ev["effective"], "tm": m0 - 1 + h})
                rows.append(r)
        events.append(e)

    calibrate(rows, events)
    for r in rows:
        for who in METHODS:
            r[who + "_err"] = None if _err(r[who], r["actual"]) is None else round(_err(r[who], r["actual"]), 2)
    def sel(**kw):
        return [r for r in rows if all(r[k] == v for k, v in kw.items())]

    summary = {
        "all": score(rows),
        "contaminated": score(sel(blind=False)),
        "blind": score(sel(blind=True)),
        "by_target": {t: score(sel(target=t)) for t in ("seoul", "gap")},
        "by_horizon": {str(h): score(sel(h=h)) for h in HORIZONS},
    }
    for e in events:
        del e["base_m"]
        e["targets"] = [{k: v for k, v in r.items() if k not in ("id", "blind", "effective", "tm")}
                        for r in e["targets"]]
    return {
        "meta": {
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "knowledge_cutoff": KNOWLEDGE_CUTOFF,
            "last_final_month": a["meta"].get("last_final_month"),
            "last_month": a["meta"]["last_month"],
            "horizons": list(HORIZONS), "flat_band": FLAT,
            "methods": list(METHODS), "prior": PRIOR.tolist(), "prior_n": PRIOR_N,
        },
        "summary": summary,
        "events": events,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd")
    c = sub.add_parser("context", help="이슈 시행 직전까지의 지표만 출력 (예측 작성용)")
    c.add_argument("id")
    b = sub.add_parser("build", help="web/data/forecast.json 작성")
    b.add_argument("--out", default=str(OUT))
    args = ap.parse_args(argv)
    a = json.loads(ANALYSIS.read_text("utf-8"))
    if args.cmd == "context":
        json.dump(context(a, args.id), sys.stdout, ensure_ascii=False, indent=1)
        print()
        return 0
    res = build(a)
    out = getattr(args, "out", str(OUT))
    with open(out, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    s = res["summary"]["all"]
    print(f"{out} 작성: 이슈 {len(res['events'])}개, 채점 {s['claude']['n']}건 · "
          + " / ".join(f"{w} 방향 {s[w]['hit']} 오차 {s[w]['mae']}%p" for w in METHODS))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
