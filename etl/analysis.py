"""가격 변동 요인 분석: 품질 보정 가격지수 + 이슈별 이벤트 스터디.

왜 중위가가 아니라 지수인가
  중위가는 '그 달에 어떤 집이 팔렸는가'에 따라 움직인다. 규제로 강남 거래가 끊기면
  집값이 그대로여도 서울 중위가는 내려간다. 그래서 같은 단지·같은 면적(=같은 집)의
  가격 변화만으로 지수를 만든다.

  log(만원/㎡) = 집 고정효과(단지 × 전용면적 1㎡ 단위) + 월 효과 + 오차

  월 효과가 지수다. 집 고정효과가 입지·브랜드·면적·연식(거래 시점 차이는 월 효과로 감)을
  흡수하므로, 한 번만 거래된 집은 지수에 기여하지 않는다(반복매매 지수와 같은 원리).

이벤트 스터디
- did: 시행일 전후 각 12개월 창에서
    log 가격 = 집 고정효과 + 월 효과 + Σ_k β_k · [영향 집단 × 시행 후 k개월]
  β_k는 비교 집단 대비 영향 집단의 가격 차이(시행 직전 달 k=-1 기준). 표준오차는 단지 단위
  군집 강건 표준오차. 시행 전 β(k<-1)가 0 근처여야 '평행 추세' 가정이 그럴듯하다.
- its: 서울 지수의 직전 12개월 추세를 연장한 값과 실제 값의 차이.

산출물: web/data/analysis.json
"""
from __future__ import annotations

import argparse
import json
import math
from datetime import date, datetime, timezone

import numpy as np

from . import store
from .events import EVENTS
from .geocode import complex_id
from .regions import SEOUL_GU

OUT = store.ROOT / "web" / "data" / "analysis.json"
BASE_YM = (2006, 1)
EPOCH = date(2006, 1, 1)
DAYS_PER_MONTH = 30.4375
GU_CODES = sorted(SEOUL_GU)
PRE, POST = 12, 12          # 이벤트 창 (개월)
SUMMARY_POST = 6            # 요약 효과: 시행 후 0~5개월 평균
OUTLIER = 0.5               # 집 고정효과 대비 log 차이가 이보다 크면(≈ ±40% 이상) 이상 거래로 본다


def month_index(ym: str) -> int:
    return (int(ym[:4]) - BASE_YM[0]) * 12 + int(ym[4:6]) - 1


def month_label(m: int) -> str:
    return f"{BASE_YM[0] + m // 12}{m % 12 + 1:02d}"


def day_number(d: str) -> int:
    return (date.fromisoformat(d) - EPOCH).days


# ---------------------------------------------------------------- 데이터

class Data:
    """거래 원장을 분석용 배열로. 해제 신고·직거래(가족 간 거래가 섞임)는 뺀다."""

    def __init__(self, rows):
        gu_pos = {g: i for i, g in enumerate(GU_CODES)}
        units: dict[tuple, int] = {}
        cxs: dict[str, int] = {}
        dongs: dict[tuple, int] = {}
        m, day, y, price, unit, cx, gu, dong = [], [], [], [], [], [], [], []
        for r in rows:
            g = r["sgg_cd"]
            if r["cancel"] == "1" or g not in gu_pos or r.get("deal_kind", "") == "직거래":
                continue
            try:
                area, p = float(r["area_m2"]), float(r["price"])
                d = int(r["day"] or 0)
            except ValueError:
                continue
            if area <= 0 or p <= 0:
                continue
            ym = r["ym"]
            mi = month_index(ym)
            dn = r["dong"].strip()
            cid = complex_id(g, dn, r["jibun"], r["apt_name"], r.get("apt_seq", ""))
            c = cxs.setdefault(cid, len(cxs))
            u = units.setdefault((c, round(area)), len(units))
            dk = dongs.setdefault((g, dn), len(dongs))
            dd = (date(int(ym[:4]), int(ym[4:]), max(1, min(d, 28))) - EPOCH).days
            m.append(mi); day.append(dd); y.append(math.log(p / area)); price.append(p)
            unit.append(u); cx.append(c); gu.append(gu_pos[g]); dong.append(dk)
        self.m = np.array(m, dtype=np.int32)
        self.day = np.array(day, dtype=np.int32)
        self.y = np.array(y, dtype=np.float64)
        self.price = np.array(price, dtype=np.float64)
        self.unit = np.array(unit, dtype=np.int64)
        self.cx = np.array(cx, dtype=np.int64)
        self.gu = np.array(gu, dtype=np.int16)
        self.dong = np.array(dong, dtype=np.int64)
        self.dong_keys = list(dongs)
        self.n_units = len(units)
        self.n_months = int(self.m.max()) + 1 if len(m) else 0
        self.keep = np.ones(len(m), dtype=bool)

    def __len__(self):
        return len(self.y)

    # 집단 지정 -----------------------------------------------------------
    def dong_mask(self, pairs) -> np.ndarray:
        want = {(g, d) for g, d in pairs}
        ids = np.array([i for i, k in enumerate(self.dong_keys) if k in want], dtype=np.int64)
        return np.isin(self.dong, ids)

    def gu_mask(self, codes) -> np.ndarray:
        ids = [GU_CODES.index(c) for c in codes]
        return np.isin(self.gu, ids)

    def group_mask(self, spec: dict, unit_price: np.ndarray | None) -> np.ndarray:
        mask = np.ones(len(self), dtype=bool)
        if "gu" in spec:
            mask &= self.gu_mask(spec["gu"])
        if "not_gu" in spec:
            mask &= ~self.gu_mask(spec["not_gu"])
        if "dong" in spec:
            mask &= self.dong_mask(spec["dong"])
        if "not_dong" in spec:
            mask &= ~self.dong_mask(spec["not_dong"])
        if "price_min" in spec or "price_max" in spec:
            up = unit_price[self.unit]
            mask &= ~np.isnan(up)
            if "price_min" in spec:
                mask &= up > spec["price_min"]
            if "price_max" in spec:
                mask &= up <= spec["price_max"]
        return mask


# ---------------------------------------------------------------- 고정효과 추정

def _group_mean(idx, vals, n, counts):
    s = np.bincount(idx, weights=vals, minlength=n)
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(counts > 0, s / np.maximum(counts, 1), 0.0)


def two_way(y, a_idx, b_idx, na, nb, iters=500, tol=1e-9):
    """y = a[a_idx] + b[b_idx] + e 를 교대 투영으로 푼다. (a, b, 잔차) 반환."""
    ca = np.bincount(a_idx, minlength=na).astype(float)
    cb = np.bincount(b_idx, minlength=nb).astype(float)
    b = np.zeros(nb)
    a = np.zeros(na)
    for _ in range(iters):
        a = _group_mean(a_idx, y - b[b_idx], na, ca)
        nb_ = _group_mean(b_idx, y - a[a_idx], nb, cb)
        done = np.max(np.abs(nb_ - b)) < tol
        b = nb_
        if done:
            break
    a = _group_mean(a_idx, y - b[b_idx], na, ca)
    return a, b, y - a[a_idx] - b[b_idx], cb


def demean_two_way(M, a_idx, b_idx, na, nb, iters=500, tol=1e-9):
    """M의 각 열에서 두 방향 고정효과를 걷어낸 잔차 (FWL용)."""
    out = np.empty_like(M)
    for j in range(M.shape[1]):
        out[:, j] = two_way(M[:, j], a_idx, b_idx, na, nb, iters, tol)[2]
    return out


def compact(idx):
    """사용된 값만 0..k-1로 다시 번호 매김."""
    uniq, inv = np.unique(idx, return_inverse=True)
    return inv, len(uniq)


def fit_index(data: Data, sel: np.ndarray, group: np.ndarray | None = None, n_groups: int = 1):
    """선택된 거래로 월(×집단) 지수를 추정. log 지수 배열 [집단, 월] 과 표본 수 반환."""
    sel = sel & data.keep
    idx = np.flatnonzero(sel)
    u, nu = compact(data.unit[idx])
    rep = np.bincount(u)[u] >= 2
    idx, u = idx[rep], u[rep]
    u, nu = compact(u)
    T = data.n_months
    g = np.zeros(len(idx), dtype=np.int64) if group is None else group[idx].astype(np.int64)
    t = g * T + data.m[idx]
    _, b, _, cb = two_way(data.y[idx], u, t, nu, n_groups * T)
    b = b.reshape(n_groups, T)
    cnt = cb.reshape(n_groups, T)
    b = np.where(cnt > 0, b, np.nan)
    return b, cnt


def normalize(b, ref):
    return b - b[..., [ref]] if b.ndim > 1 else b - b[ref]


def trim_outliers(data: Data):
    """서울 전체 지수로 한 번 맞춘 뒤 잔차가 너무 큰 거래(가족 간 저가 거래, 오기 등)를 뺀다."""
    idx = np.arange(len(data))
    u, nu = compact(data.unit)
    _, _, res, _ = two_way(data.y, u, data.m.astype(np.int64), nu, data.n_months)
    singles = np.bincount(u)[u] < 2
    data.keep = singles | (np.abs(res) <= OUTLIER)
    return int((~data.keep).sum())


# ---------------------------------------------------------------- 시세 기준 가격대

def unit_price_at(data: Data, log_index: np.ndarray, m0: int) -> np.ndarray:
    """시행 직전 시세(만원)로 가격대를 나눈다.

    분석 창(시행 전 12개월) 안의 거래로 가격대를 나누면, 우연히 비싸게 팔린 집이 '고가'로 분류됐다가
    다음 거래에서 제자리로 돌아오는 것(평균 회귀)이 효과처럼 보인다. 그래서 창 바로 앞의 12개월
    (시행 24~13개월 전) 거래가를 서울 지수로 시행 직전 달까지 끌어올려 집별 중위값을 쓴다.
    """
    ref = m0 - 1
    sel = data.keep & (data.m >= m0 - 2 * PRE) & (data.m < m0 - PRE)
    idx = np.flatnonzero(sel)
    adj = data.price[idx] * np.exp(log_index[ref] - log_index[data.m[idx]])
    out = np.full(data.n_units, np.nan)
    order = np.argsort(data.unit[idx], kind="stable")
    us, vs = data.unit[idx][order], adj[order]
    if len(us) == 0:
        return out
    cuts = np.flatnonzero(np.diff(us)) + 1
    for grp_u, grp_v in zip(np.split(us, cuts), np.split(vs, cuts)):
        out[grp_u[0]] = float(np.median(grp_v))
    return out


# ---------------------------------------------------------------- 이벤트 스터디

def event_study(data: Data, treated: np.ndarray, control: np.ndarray, ev_day: int,
                pre: int = PRE, post: int = POST, summary_post: int = SUMMARY_POST):
    rel_all = np.floor((data.day - ev_day) / DAYS_PER_MONTH).astype(np.int64)
    sel = data.keep & (treated | control) & (rel_all >= -pre) & (rel_all <= post)
    idx = np.flatnonzero(sel)
    u, nu = compact(data.unit[idx])
    rep = np.bincount(u)[u] >= 2
    idx = idx[rep]
    if len(idx) < 200:
        return None
    u, nu = compact(data.unit[idx])
    t, nt = compact(data.m[idx])
    rel = rel_all[idx]
    tr = treated[idx]
    ks = [k for k in range(-pre, post + 1) if k != -1]
    X = np.zeros((len(idx), len(ks)))
    for j, k in enumerate(ks):
        X[:, j] = (tr & (rel == k)).astype(float)
    # 표본이 없는 k는 빼고 추정
    has = X.sum(0) > 0
    ks = [k for k, h in zip(ks, has) if h]
    X = X[:, has]
    y = data.y[idx]
    yd = two_way(y, u, t, nu, nt)[2]
    Xd = demean_two_way(X, u, t, nu, nt)
    XtX = Xd.T @ Xd
    try:
        XtX_inv = np.linalg.pinv(XtX)
    except np.linalg.LinAlgError:
        return None
    beta = XtX_inv @ (Xd.T @ yd)
    e = yd - Xd @ beta
    # 단지 군집 강건 분산
    c, nc = compact(data.cx[idx])
    scores = np.zeros((nc, X.shape[1]))
    np.add.at(scores, c, Xd * e[:, None])
    meat = scores.T @ scores
    n, kdim = Xd.shape
    dof = nu + nt + kdim
    adj = nc / max(nc - 1, 1) * (n - 1) / max(n - dof, 1)
    V = XtX_inv @ meat @ XtX_inv * adj
    se = np.sqrt(np.clip(np.diag(V), 0, None))

    def combo(lo, hi):
        w = np.array([1.0 if lo <= k <= hi else 0.0 for k in ks])
        if w.sum() == 0:
            return None
        w /= w.sum()
        est = float(w @ beta)
        s = float(math.sqrt(max(w @ V @ w, 0)))
        return {"est": est, "se": s}

    post_hi = min(summary_post - 1, post)
    summary = combo(0, post_hi)
    pre_chk = combo(-pre, -2)

    # 추세 보정: 시행 전 β(기준달 -1의 0 포함)에 직선을 맞춰 연장한 값과 시행 후 β의 차이.
    # 영향 집단이 원래 더 빨리 오르거나 내리던 중이었다면 단순 비교는 그 추세를 효과로 착각한다.
    kidx = {k: j for j, k in enumerate(ks)}
    pre_ks = [k for k in ks if k <= -2]
    trend_line = None
    trend_adj = None
    post_ks = [k for k in ks if 0 <= k <= post_hi]
    if len(pre_ks) >= 4 and post_ks:
        pts = pre_ks + [-1]
        A = np.array([[1.0, k] for k in pts])
        S = np.zeros((len(pts), len(ks)))
        for r, k in enumerate(pre_ks):
            S[r, kidx[k]] = 1.0
        L = np.linalg.pinv(A.T @ A) @ A.T @ S          # (2, K): β → (절편, 기울기)
        pred = {k: np.array([1.0, k]) @ L for k in ks}  # 각 k의 추세값 = pred[k] @ β
        w = np.zeros(len(ks))
        for k in post_ks:
            e = np.zeros(len(ks)); e[kidx[k]] = 1.0
            w += (e - pred[k]) / len(post_ks)
        trend_adj = {"est": float(w @ beta), "se": float(math.sqrt(max(w @ V @ w, 0)))}
        trend_line = [round(float(pred[k] @ beta), 5) for k in ks]

    # 거래량: 영향 집단·비교 집단의 시행 전/후 월평균 건수 비율
    def vol(mask):
        r = rel_all[data.keep & mask]
        before = np.sum((r >= -6) & (r <= -1)) / 6
        after_n = min(6, post + 1)
        after = np.sum((r >= 0) & (r <= after_n - 1)) / after_n
        return before, after

    tb, ta = vol(treated)
    cb_, ca_ = vol(control)
    vol_ratio = None
    if tb > 0 and cb_ > 0 and ca_ > 0:
        vol_ratio = (ta / tb) / (ca_ / cb_)

    return {
        "k": ks,
        "beta": [round(float(b), 5) for b in beta],
        "se": [round(float(s), 5) for s in se],
        "summary": summary,
        "trend_adjusted": trend_adj,
        "trend": trend_line,
        "pre": pre_chk,
        "n": int(len(idx)),
        "n_treated": int(tr.sum()),
        "n_complex": int(nc),
        "volume": {"treated_before": round(tb, 1), "treated_after": round(ta, 1),
                   "control_before": round(cb_, 1), "control_after": round(ca_, 1),
                   "relative": None if vol_ratio is None else round(vol_ratio, 3)},
    }


def its(log_index: np.ndarray, counts: np.ndarray, m0: int, last_m: int, pre: int = PRE, post: int = POST):
    """직전 12개월 추세 연장 대비 이탈. 반환: 상대 개월별 (실제, 추세) log 값과 요약."""
    pre_m = np.arange(m0 - pre, m0)
    yv = log_index[pre_m]
    ok = ~np.isnan(yv)
    if ok.sum() < 6:
        return None
    A = np.vstack([np.ones(ok.sum()), pre_m[ok] - m0]).T
    coef, *_ = np.linalg.lstsq(A, yv[ok], rcond=None)
    resid = yv[ok] - A @ coef
    s = float(np.sqrt(resid @ resid / max(ok.sum() - 2, 1)))
    ks = list(range(-pre, post + 1))
    actual, trend = [], []
    for k in ks:
        mm = m0 + k
        actual.append(None if mm > last_m or mm < 0 or np.isnan(log_index[mm]) else round(float(log_index[mm]), 5))
        trend.append(round(float(coef[0] + coef[1] * k), 5))
    post_ks = [k for k in range(0, SUMMARY_POST) if m0 + k <= last_m]
    summary = None
    if post_ks:
        dev = [log_index[m0 + k] - (coef[0] + coef[1] * k) for k in post_ks]
        # 예측 오차: 잔차 표준편차 × 외삽 거리 보정(근사)
        lev = [1 + 1 / ok.sum() + (k - np.mean(pre_m[ok] - m0)) ** 2 / np.sum((pre_m[ok] - m0 - np.mean(pre_m[ok] - m0)) ** 2) for k in post_ks]
        se = s * math.sqrt(np.mean(lev) / len(post_ks)) if len(post_ks) else None
        summary = {"est": float(np.mean(dev)), "se": se, "months": len(post_ks)}
    before = float(np.nansum(counts[m0 - 6:m0]) / 6)
    after_ms = [m0 + k for k in range(6) if m0 + k <= last_m]
    after = float(np.nansum(counts[after_ms]) / len(after_ms)) if after_ms else None
    return {"k": ks, "actual": actual, "trend": trend, "summary": summary,
            "slope_pre": round(float(coef[1]), 5),
            "volume": {"before": round(before, 1), "after": None if after is None else round(after, 1)}}


# ---------------------------------------------------------------- 판정

def _sig(x):
    return bool(x and x["se"] and abs(x["est"]) > 1.96 * x["se"])


def verdict(did: dict | None, placebo: dict | None) -> dict:
    """가격 효과 판정. 단순·추세 보정 추정이 같은 방향으로 유의하고, 1년 앞당긴 위약 검정에서
    같은 방향·비슷한 크기의 '효과'가 나오지 않을 때만 효과가 있다고 본다."""
    if not did:
        return {"price": "na", "volume": "na"}
    s, t = did.get("summary"), did.get("trend_adjusted")
    pt = (placebo or {}).get("trend_adjusted")
    price = "none"
    if _sig(s) and _sig(t) and (s["est"] > 0) == (t["est"] > 0):
        same_dir = pt is not None and (pt["est"] > 0) == (t["est"] > 0)
        if not same_dir or abs(pt["est"]) < 0.5 * abs(t["est"]):
            price = "up" if t["est"] > 0 else "down"
        else:
            price = "trend"      # 효과처럼 보이지만 이전부터 이어진 추세와 구분 안 됨
    elif _sig(t) or _sig(s):
        price = "weak"
    rv = (did.get("volume") or {}).get("relative")
    volume = "na" if rv is None else ("down" if rv < 0.7 else ("up" if rv > 1.3 else "flat"))
    return {"price": price, "volume": volume}


# ---------------------------------------------------------------- 조립

def run(rows, last_final: str | None = None) -> dict:
    data = Data(rows)
    dropped = trim_outliers(data)
    T = data.n_months
    last_m = int(data.m.max())
    all_sel = np.ones(len(data), dtype=bool)

    # 서울 지수
    b_seoul, cnt_seoul = fit_index(data, all_sel)
    b_seoul = b_seoul[0]
    vol_seoul = np.bincount(data.m[data.keep], minlength=T).astype(float)
    base = month_index("201701") if T > month_index("201701") else 0
    seoul_idx = normalize(b_seoul, base)

    # 구별 지수 (구마다 같은 기준월로 정규화: 구간 수준 비교가 아니라 변화율 비교용)
    b_gu, _ = fit_index(data, all_sel, data.gu.astype(np.int64), len(GU_CODES))
    gu_idx = normalize(b_gu, base)
    gu_vol = np.zeros((len(GU_CODES), T))
    np.add.at(gu_vol, (data.gu[data.keep].astype(np.int64), data.m[data.keep]), 1)

    # 중위가 (비교용): 만원/3.3㎡
    ppy = np.exp(data.y) * 3.3058
    med = np.full(T, np.nan)
    for mm in range(T):
        v = ppy[(data.m == mm) & data.keep]
        if len(v):
            med[mm] = float(np.median(v))

    def ser(a, nd=4):
        return [None if (x is None or np.isnan(x)) else round(float(x), nd) for x in a]

    events_out = []
    for ev in EVENTS:
        ev_day = day_number(ev["effective"])
        m0 = month_index(ev["effective"][:4] + ev["effective"][5:7])
        if m0 - PRE < 0 or m0 > last_m:
            continue
        d = ev["design"]
        out = {k: ev[k] for k in ("id", "effective", "announced", "kind", "title", "desc")}
        out["sources"] = ev.get("sources", [])
        out["design"] = d["type"]
        out["months_after"] = last_m - m0
        out["its"] = its(b_seoul, vol_seoul, m0, last_m)
        if d["type"] == "did":
            up = None
            if any(k.startswith("price") for k in list(d["treated"]) + list(d["control"])):
                up = unit_price_at(data, b_seoul, m0)
            tr = data.group_mask(d["treated"], up)
            ct = data.group_mask(d["control"], up) & ~tr
            post = d.get("post", POST)
            res = event_study(data, tr, ct, ev_day, PRE, min(post, POST), min(SUMMARY_POST, post + 1))
            out["did"] = res
            # 위약 검정: 같은 설계를 1년 앞당긴 가짜 시행일에 적용. 효과가 0 근처여야 설계를 믿을 만하다.
            pm0 = m0 - 12
            if res is not None and pm0 - 2 * PRE >= 0:
                pup = unit_price_at(data, b_seoul, pm0) if up is not None else None
                ptr = data.group_mask(d["treated"], pup)
                pct = data.group_mask(d["control"], pup) & ~ptr
                pres = event_study(data, ptr, pct, ev_day - 365, PRE, min(post, POST), min(SUMMARY_POST, post + 1))
                if pres is not None:
                    out["placebo"] = {"summary": pres["summary"], "trend_adjusted": pres["trend_adjusted"]}
            out["verdict"] = verdict(res, out.get("placebo"))
            out["treated_label"] = d["treated_label"]
            out["control_label"] = d["control_label"]
            # 두 집단의 지수 (창 안에서, 시행 직전 달 = 0)
            if res is not None:
                grp = np.where(tr, 0, 1)
                win = (tr | ct) & (data.m >= m0 - PRE) & (data.m <= min(m0 + POST, last_m))
                b2, _ = fit_index(data, win, grp, 2)
                ms = list(range(m0 - PRE, min(m0 + POST, last_m) + 1))
                ref = m0 - 1
                out["groups"] = {
                    "months": [month_label(x) for x in ms],
                    "treated": ser([b2[0, x] - b2[0, ref] for x in ms]),
                    "control": ser([b2[1, x] - b2[1, ref] for x in ms]),
                }
        events_out.append(out)

    gen = datetime.now(timezone.utc).isoformat(timespec="seconds")
    return {
        "meta": {
            "generated_at": gen,
            "rows": int(len(data)), "rows_used": int(data.keep.sum()), "outliers_dropped": dropped,
            "units": int(data.n_units), "base_month": month_label(base),
            "last_month": month_label(last_m), "last_final_month": last_final,
            "method": "단지×전용면적(1㎡) 고정효과 + 월 효과 (반복매매형). 직거래·해제 거래 제외, 잔차 ±0.5 log 초과 거래 제외.",
        },
        "months": [month_label(x) for x in range(T)],
        "seoul": {"index": ser(seoul_idx), "volume": [int(x) for x in vol_seoul], "median_ppy": ser(med, 1)},
        "gu": {g: {"index": ser(gu_idx[i]), "volume": [int(x) for x in gu_vol[i]]} for i, g in enumerate(GU_CODES)},
        "gu_names": {g: SEOUL_GU[g] for g in GU_CODES},
        "events": events_out,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default=str(OUT))
    args = ap.parse_args(argv)
    seoul = store.ROOT / "web" / "data" / "seoul.json"
    last_final = json.loads(seoul.read_text("utf-8"))["meta"].get("last_final_month") if seoul.exists() else None
    res = run(store.iter_all(), last_final)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    m = res["meta"]
    print(f"{args.out} 작성: 거래 {m['rows_used']:,}건 사용 (이상 거래 {m['outliers_dropped']:,}건 제외), 이슈 {len(res['events'])}개")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
