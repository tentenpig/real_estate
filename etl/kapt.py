"""단지 세대수·동수 수집 (공동주택관리정보시스템 K-apt, 국토교통부 공동주택 API).

실거래 자료에는 세대수가 없어, 공공데이터포털의 두 API로 받는다. 같은 인증키(DATA_GO_KR_SERVICE_KEY)를
쓰지만 API마다 활용신청이 따로 필요하다.
  1) 국토교통부_공동주택 단지 목록제공 서비스  : 자치구별 단지코드(kaptCode) 목록
  2) 국토교통부_공동주택 기본 정보제공 서비스  : 단지코드별 세대수·동수·사용승인일·주소

K-apt에는 관리 의무가 있는 단지(대략 150세대 이상 등)만 올라 있어, 작은 단지는 세대수가 비어 있다.
세대수는 거의 바뀌지 않으므로 한 번 받은 단지는 다시 받지 않는다.

출력: data/kapt.csv
"""
from __future__ import annotations

import argparse
import csv
import http.client
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

from . import store
from .regions import SEOUL_GU

KAPT_FILE = store.ROOT / "data" / "kapt.csv"
FIELDS = ["kapt_code", "name", "sgg_cd", "bjd_code", "addr", "road", "households", "dongs", "use_date", "fetched_at"]
BASE = "https://apis.data.go.kr/1613000"
# 서비스 버전이 바뀌어 온 이력이 있어, 응답하는 첫 주소를 쓴다.
LIST_OPS = [("AptListService4", "getSigunguAptList4"), ("AptListService3", "getSigunguAptList3")]
BASIS_OPS = [("AptBasisInfoServiceV5", "getAphusBassInfoV5"), ("AptBasisInfoServiceV4", "getAphusBassInfoV4"),
             ("AptBasisInfoServiceV3", "getAphusBassInfoV3")]


class KaptError(RuntimeError):
    pass


def parse_items(text: str) -> tuple[list[dict], int | None]:
    """XML이든 JSON이든 item 목록과 totalCount를 꺼낸다. 오류 응답은 KaptError."""
    text = text.strip()
    if text.startswith("{"):
        d = json.loads(text)
        resp = d.get("response", d)
        hdr = resp.get("header", {})
        code = str(hdr.get("resultCode", "00"))
        if code not in ("00", "000"):
            raise KaptError(f"API 오류 {code}: {hdr.get('resultMsg', '')}")
        body = resp.get("body", {})
        items = body.get("items", body.get("item", []))
        if isinstance(items, dict):
            items = items.get("item", items)
        if isinstance(items, dict):
            items = [items]
        return [{k: ("" if v is None else str(v)).strip() for k, v in it.items()} for it in items or []], \
            int(body["totalCount"]) if str(body.get("totalCount", "")).isdigit() else None
    root = ET.fromstring(text)
    reason = root.findtext(".//returnReasonCode")
    if reason:
        raise KaptError(f"API 오류 {reason}: {root.findtext('.//returnAuthMsg') or ''}")
    code = (root.findtext(".//header/resultCode") or "00").strip()
    if code not in ("00", "000"):
        raise KaptError(f"API 오류 {code}: {root.findtext('.//header/resultMsg') or ''}")
    items = [{c.tag: (c.text or "").strip() for c in it} for it in root.iter("item")]
    tc = (root.findtext(".//body/totalCount") or "").strip()
    return items, int(tc) if tc.isdigit() else None


def pick(d: dict, *keys: str) -> str:
    for k in keys:
        if d.get(k):
            return d[k]
    return ""


class Client:
    def __init__(self, key: str, timeout: float = 30, pause: float = 0.05, retries: int = 4):
        self.key = urllib.parse.unquote(key)
        self.retries = retries
        self.timeout, self.pause = timeout, pause
        self.list_op = self.basis_op = None
        self.calls = 0

    def _get(self, svc: str, op: str, params: dict) -> str:
        q = urllib.parse.urlencode({"serviceKey": self.key, **params})
        url = f"{BASE}/{svc}/{op}?{q}"
        last = "응답 없음"
        for attempt in range(self.retries):
            try:
                self.calls += 1
                with urllib.request.urlopen(url, timeout=self.timeout) as r:
                    time.sleep(self.pause)
                    return r.read().decode("utf-8", "replace")
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", "replace")[:300].replace("\n", " ")
                last = f"HTTP {e.code} {body}"
                if e.code in (400, 401, 403, 404):
                    break
            except (urllib.error.URLError, http.client.HTTPException, OSError) as e:
                last = f"{type(e).__name__}: {e}"
            time.sleep(min(30, 3 * 2 ** attempt))
        raise KaptError(last)

    def _try(self, ops, attr, params):
        """처음에는 후보 주소를 차례로 시도하고, 응답한 주소를 기억한다."""
        cands = [getattr(self, attr)] if getattr(self, attr) else ops
        last = None
        for svc, op in cands:
            try:
                items, total = parse_items(self._get(svc, op, params))
                setattr(self, attr, (svc, op))
                return items, total
            except (KaptError, ET.ParseError, json.JSONDecodeError) as e:
                last = f"{svc}/{op}: {e}"
        raise KaptError(last or "실패")

    def complexes(self, sgg_cd: str) -> list[dict]:
        out, page = [], 1
        while True:
            items, total = self._try(LIST_OPS, "list_op", {"sigunguCode": sgg_cd, "pageNo": page, "numOfRows": 1000})
            out += items
            if not items or total is None or len(out) >= total:
                return out
            page += 1

    def basis(self, kapt_code: str) -> dict:
        items, _ = self._try(BASIS_OPS, "basis_op", {"kaptCode": kapt_code})
        return items[0] if items else {}


def load(path=KAPT_FILE) -> dict[str, dict]:
    if not path.exists():
        return {}
    with open(path, newline="", encoding="utf-8") as f:
        return {r["kapt_code"]: r for r in csv.DictReader(f)}


def save(rows: dict[str, dict], path=KAPT_FILE) -> None:
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for k in sorted(rows):
            w.writerow({c: rows[k].get(c, "") for c in FIELDS})
    tmp.replace(path)


def to_row(code: str, listed: dict, info: dict, sgg: str) -> dict:
    return {
        "kapt_code": code,
        "name": pick(info, "kaptName") or pick(listed, "kaptName"),
        "sgg_cd": sgg,
        "bjd_code": pick(info, "bjdCode") or pick(listed, "bjdCode"),
        "addr": pick(info, "kaptAddr") or pick(listed, "kaptAddr", "as1"),
        "road": pick(info, "doroJuso") or pick(listed, "doroJuso"),
        "households": pick(info, "kaptdaCnt", "hoCnt"),
        "dongs": pick(info, "kaptDongCnt"),
        "use_date": pick(info, "kaptUsedate"),
        "fetched_at": store.today(),
    }


# ---------------------------------------------------------------- 실거래 단지와 연결

_NUM = re.compile(r"(\d+)(?:-(\d+))?")


def _norm_jibun(s: str) -> str:
    m = _NUM.search(s or "")
    if not m:
        return ""
    return f"{int(m[1])}" + (f"-{int(m[2])}" if m[2] and int(m[2]) else "")


def _norm_name(s: str) -> str:
    s = re.sub(r"\(.*?\)|아파트|apt|APT|\s", "", s or "")
    return s.lower()


def index(rows: dict[str, dict]) -> dict:
    """(구, 동, 지번) / (구, 도로명주소) / (구, 동, 단지명) → K-apt 행."""
    by_jibun, by_road, by_name = {}, {}, {}
    for r in rows.values():
        sgg = r.get("sgg_cd") or (r.get("bjd_code") or "")[:5]
        addr = r.get("addr", "")
        # "서울특별시 강남구 대치동 316 은마아파트" → 동, 지번
        m = re.search(r"\s(\S+[동가로])\s+(?:산\s*)?(\d+(?:-\d+)?)", addr)
        if m:
            by_jibun.setdefault((sgg, m[1], _norm_jibun(m[2])), r)
            by_name.setdefault((sgg, m[1], _norm_name(r.get("name"))), r)
        road = re.sub(r"^\S+\s+\S+\s+", "", r.get("road", "")).strip()  # 시·구 떼기
        road = re.sub(r"\s*\(.*\)$", "", road)
        if road:
            by_road.setdefault((sgg, road), r)
    return {"jibun": by_jibun, "road": by_road, "name": by_name}


def match(idx: dict, sgg: str, dong: str, jibun: str, road: str, name: str) -> dict | None:
    return (idx["jibun"].get((sgg, dong, _norm_jibun(jibun)))
            or (idx["road"].get((sgg, road.strip())) if road else None)
            or idx["name"].get((sgg, dong, _norm_name(name))))


# ---------------------------------------------------------------- CLI

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true", help="강남구 목록과 단지 1곳만 받아 보여 준다")
    ap.add_argument("--max-minutes", type=float, default=None)
    ap.add_argument("--refresh-list", action="store_true", help="이미 받은 단지도 목록부터 다시 확인")
    args = ap.parse_args(argv)
    key = os.environ.get("DATA_GO_KR_SERVICE_KEY", "").strip()
    if not key:
        print("DATA_GO_KR_SERVICE_KEY 가 없습니다.", file=sys.stderr)
        return 2
    cli = Client(key)
    if args.check:
        cli.retries = 2
        ok = True
        print("단지 목록 API:")
        lst = []
        for svc, op in LIST_OPS:
            try:
                lst, total = parse_items(cli._get(svc, op, {"sigunguCode": "11680", "pageNo": 1, "numOfRows": 10}))
                print(f"  ✓ {svc}/{op}: 강남구 {total}개, 항목 {sorted(lst[0]) if lst else []}")
                break
            except (KaptError, ET.ParseError, json.JSONDecodeError) as e:
                print(f"  ✗ {svc}/{op}: {e}")
        else:
            ok = False
        code = pick(lst[0], "kaptCode") if lst else "A13510002"
        print(f"기본 정보 API (단지코드 {code}):")
        for svc, op in BASIS_OPS:
            try:
                items, _ = parse_items(cli._get(svc, op, {"kaptCode": code}))
                info = items[0] if items else {}
                print(f"  ✓ {svc}/{op}: 항목 {sorted(info)}")
                print("  예시:", to_row(code, lst[0] if lst else {}, info, "11680"))
                break
            except (KaptError, ET.ParseError, json.JSONDecodeError) as e:
                print(f"  ✗ {svc}/{op}: {e}")
        else:
            ok = False
        if not ok:
            print("공공데이터포털에서 '국토교통부_공동주택 단지 목록제공 서비스'와 "
                  "'국토교통부_공동주택 기본 정보제공 서비스' 활용신청이 승인됐는지 확인하세요.", file=sys.stderr)
        return 0 if ok else 1

    deadline = time.time() + args.max_minutes * 60 if args.max_minutes else None
    rows = load()
    listed: dict[str, tuple[str, dict]] = {}
    for g in SEOUL_GU:
        try:
            for it in cli.complexes(g):
                code = pick(it, "kaptCode")
                if code:
                    listed[code] = (g, it)
        except KaptError as e:
            print(f"  {SEOUL_GU[g]} 목록 실패: {e}")
    todo = [c for c in listed if c not in rows or not rows[c].get("households")]
    print(f"단지 목록 {len(listed)}개 · 세대수 받을 단지 {len(todo)}개 (저장된 {len(rows)}개)")
    done = fails = 0
    try:
        for i, code in enumerate(todo, 1):
            if deadline and time.time() > deadline:
                print("시간 예산 소진 — 저장하고 다음 실행에서 이어서 진행합니다.")
                break
            g, it = listed[code]
            try:
                info = cli.basis(code)
                fails = 0
            except KaptError as e:
                fails += 1
                if fails >= 15:
                    print(f"연속 실패로 중단: {e}")
                    break
                continue
            rows[code] = to_row(code, it, info, g)
            done += 1
            if i % 200 == 0:
                save(rows)
                print(f"  {i}/{len(todo)}  (호출 {cli.calls})")
    finally:
        save(rows)
    print(f"완료: {done}개 단지 세대수 저장, 호출 {cli.calls}회")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
