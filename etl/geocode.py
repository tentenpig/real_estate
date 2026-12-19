"""아파트 단지 좌표 수집 (카카오 로컬 API).

실거래 자료에는 좌표가 없고 '자치구 + 법정동 + 지번'만 있으므로, 원장에 등장한 단지마다
주소 → 좌표 변환을 한 번 해서 data/complexes_geo.csv 에 저장한다. 단지 위치는 바뀌지 않으므로
이미 좌표가 있는 단지는 다시 호출하지 않는다.

  KAKAO_REST_API_KEY=... python -m etl.geocode
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from . import store
from .regions import REGIONS, full_name

GEO_FILE = store.ROOT / "data" / "complexes_geo.csv"
GEO_FIELDS = ["cid", "sgg_cd", "dong", "jibun", "road", "apt_name", "lat", "lng", "method", "fetched_at"]
KAKAO = "https://dapi.kakao.com/v2/local/search"


def complex_id(sgg_cd: str, dong: str, jibun: str, apt_name: str, apt_seq: str = "") -> str:
    """단지 식별자. 상세 자료의 단지 일련번호가 있으면 그것을, 없으면 (구, 동, 지번)·단지명을 쓴다."""
    if apt_seq and apt_seq.strip():
        return f"seq:{apt_seq.strip()}"
    jibun = jibun.strip()
    return f"{sgg_cd}|{dong.strip()}|{jibun}" if jibun else f"{sgg_cd}|{dong.strip()}|#{apt_name.strip()}"


def load_geo(path=GEO_FILE) -> dict[str, dict]:
    if not path.exists():
        return {}
    with path.open(newline="", encoding="utf-8") as f:
        return {r["cid"]: r for r in csv.DictReader(f)}


def save_geo(geo: dict[str, dict], path=GEO_FILE) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, GEO_FIELDS, lineterminator="\n")
        w.writeheader()
        for k in sorted(geo):
            w.writerow({x: geo[k].get(x, "") for x in GEO_FIELDS})


def complexes_in_ledger(rows) -> dict[str, dict]:
    """원장의 단지 목록. 이름은 가장 최근 거래의 이름을 쓴다."""
    out: dict[str, dict] = {}
    for r in rows:
        cid = complex_id(r["sgg_cd"], r["dong"], r["jibun"], r["apt_name"], r.get("apt_seq", ""))
        out[cid] = {"cid": cid, "sgg_cd": r["sgg_cd"], "dong": r["dong"].strip(),
                    "jibun": r["jibun"].strip(), "road": (r.get("road_name") or "").strip(),
                    "apt_name": r["apt_name"].strip()}
    return out


class Kakao:
    def __init__(self, key: str, pause: float = 0.03):
        self.key, self.pause, self.calls = key, pause, 0

    def _get(self, kind: str, query: str) -> list[dict]:
        url = f"{KAKAO}/{kind}.json?" + urllib.parse.urlencode({"query": query, "size": 5})
        req = urllib.request.Request(url, headers={"Authorization": f"KakaoAK {self.key}"})
        for attempt in range(4):
            try:
                self.calls += 1
                with urllib.request.urlopen(req, timeout=20) as resp:
                    time.sleep(self.pause)
                    return json.load(resp).get("documents", [])
            except urllib.error.HTTPError as e:
                if e.code in (401, 403):
                    body = e.read().decode("utf-8", "replace")[:200]
                    raise RuntimeError(f"카카오 API 인증 실패 ({e.code}): {body}") from e
                if e.code == 429 or e.code >= 500:
                    time.sleep(2 ** attempt)
                    continue
                return []
            except (urllib.error.URLError, TimeoutError):
                time.sleep(2 ** attempt)
        return []

    def locate(self, c: dict) -> tuple[str, str, str] | None:
        gu = REGIONS.get(c["sgg_cd"], "")
        full = full_name(c["sgg_cd"]) if gu else ""
        if c["jibun"]:
            docs = self._get("address", f"{full} {c['dong']} {c['jibun']}")
            if docs:
                return docs[0]["y"], docs[0]["x"], "address"
        if c.get("road"):
            docs = self._get("address", f"{full} {c['road']}")
            if docs:
                return docs[0]["y"], docs[0]["x"], "road"
        # 주소로 못 찾으면 단지명으로 검색, 같은 구 안의 아파트 결과만 채택
        docs = self._get("keyword", f"{gu} {c['dong']} {c['apt_name']} 아파트")
        for d in docs:
            if gu.split()[-1] in d.get("address_name", "") and "아파트" in d.get("category_name", ""):
                return d["y"], d["x"], "keyword"
        return None


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--max-calls", type=int, default=50000)
    ap.add_argument("--max-minutes", type=float, default=None, help="이번 실행의 시간 상한(분)")
    ap.add_argument("--retry-failed", action="store_true", help="좌표를 못 찾았던 단지도 다시 시도")
    ap.add_argument("--check", action="store_true", help="인증키 점검: 주소 1건만 조회하고 저장하지 않음")
    args = ap.parse_args(argv)

    if args.check:
        key = os.environ.get("KAKAO_REST_API_KEY")
        if not key:
            print("✗ KAKAO_REST_API_KEY 가 비어 있습니다 (Secrets 이름 확인).")
            return 2
        print(f"키 길이 {len(key.strip())}자")
        try:
            hit = Kakao(key.strip()).locate({"sgg_cd": "11680", "dong": "대치동", "jibun": "316", "road": "", "apt_name": "은마"})
        except RuntimeError as e:
            print(f"✗ {e}")
            print("  → REST API 키가 맞는지, 앱의 카카오맵(로컬) 사용 설정이 켜져 있는지 확인하세요.")
            return 1
        if not hit:
            print("✗ 응답은 왔지만 좌표를 찾지 못했습니다.")
            return 1
        print(f"✓ 카카오 로컬 API 정상: 강남구 대치동 316 → 위도 {hit[0]}, 경도 {hit[1]}")
        return 0

    geo = load_geo()
    todo = [c for cid, c in complexes_in_ledger(store.iter_all()).items()
            if cid not in geo or (args.retry_failed and not geo[cid]["lat"])]
    print(f"좌표 수집 대상 단지 {len(todo)}개 (저장된 단지 {len(geo)}개)")
    if not todo:
        return 0
    key = os.environ.get("KAKAO_REST_API_KEY")
    if not key:
        print("환경변수 KAKAO_REST_API_KEY 가 필요합니다.", file=sys.stderr)
        return 2
    k = Kakao(key)
    stamp = store.today()
    deadline = time.monotonic() + args.max_minutes * 60 if args.max_minutes else None
    found = 0
    try:
        for i, c in enumerate(todo, 1):
            if k.calls >= args.max_calls:
                print("호출 상한 도달 — 다음 실행에서 이어서 진행합니다.")
                break
            if deadline and time.monotonic() > deadline:
                print("시간 상한 도달 — 다음 실행에서 이어서 진행합니다.")
                break
            hit = k.locate(c)
            lat, lng, method = hit if hit else ("", "", "fail")
            found += bool(hit)
            geo[c["cid"]] = {**c, "lat": lat, "lng": lng, "method": method, "fetched_at": stamp}
            if i % 500 == 0:
                save_geo(geo)
                print(f"  {i}/{len(todo)} (찾음 {found})", flush=True)
    finally:
        save_geo(geo)
    print(f"완료: {found}/{len(todo)} 단지 좌표 확보, 호출 {k.calls}회")
    return 0


if __name__ == "__main__":
    sys.exit(main())
