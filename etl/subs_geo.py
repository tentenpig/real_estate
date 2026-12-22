"""청약 공고 매물의 좌표 (카카오 로컬 API).

web/data/subscription_places.json 의 매물(없는 공고는 subscriptions.json 의 주소)을 좌표로 바꿔 web/data/subscription_geo.json 에 둔다.
이미 있는 좌표는 다시 받지 않고, 공고에서 빠진 매물의 좌표는 지운다. 좌표가 이상하면 그 줄을 지우고 다시 돌린다.
배포(pages.yml) 때마다 돌므로 공고만 고쳐 푸시해도 새 매물이 지도에 나온다.

찾는 순서: 지번·도로명까지 맞는 주소 → 이름 검색(같은 시·군·구만) → 동·리 중심(approx: 대략 위치)
"""
from __future__ import annotations

import json
import os
import re
import sys

from . import store
from .geocode import Kakao

DATA = store.ROOT / "web" / "data"
SUBS, PLACES, GEO = (DATA / f for f in ("subscriptions.json", "subscription_places.json", "subscription_geo.json"))


def places_of(item: dict) -> list[dict]:
    """web/subscriptions-core.js 의 placesOf 와 같은 규칙."""
    if "places" in item:
        return item["places"]
    if item.get("address"):
        p = {"name": item["title"], "address": item["address"]}
        return [{**p, "query": item["mapQuery"]} if item.get("mapQuery") else p]
    return []


def place_key(p: dict) -> str:
    return f"{p.get('address', '')}|{p.get('query', p['name'])}"


def district(text: str) -> str:
    """'서울특별시 강서구 마곡동' → '강서구', '경기도 용인시 처인구 …' → '용인시'."""
    m = re.search(r"(?<=\s)\S+?[시군구](?=\s|$)", text)
    return m[0] if m else ""


def locate(kakao, p: dict, region: str = "") -> dict | None:
    addr = p.get("address", "")
    docs = kakao._get("address", addr) if addr else []
    if docs and docs[0].get("address_type") in ("REGION_ADDR", "ROAD_ADDR"):
        return point(docs[0], "address")
    gu = district(addr) or district(region)
    for q in dict.fromkeys([p.get("query") or p["name"], p["name"]]):
        for d in kakao._get("keyword", f"{gu} {q}".strip()):
            if gu and gu in d.get("address_name", ""):
                return {**point(d, "keyword"), "found": d.get("place_name", "")}
    # 지번이 없거나 새 블록이라 못 찾으면 뒤에서부터 줄여 동·리 중심
    words = addr.split()
    while len(words) >= 3:
        docs = kakao._get("address", " ".join(words))
        if docs:
            return {**point(docs[0], "region"), "approx": True}
        words.pop()
    return None


def point(d: dict, method: str) -> dict:
    return {"lat": round(float(d["y"]), 6), "lng": round(float(d["x"]), 6), "method": method}


def update(items: list[dict], old: dict, kakao) -> tuple[dict, list[str]]:
    geo, missing = {}, []
    for item in items:
        for p in places_of(item):
            k = place_key(p)
            if k in geo:
                continue
            hit = old.get(k) or (locate(kakao, p, item.get("region", "")) if kakao else None)
            if hit:
                geo[k] = hit
            else:
                missing.append(k)
            if k not in old:
                print(f"  {'새 좌표' if hit else '못 찾음'}  {k}  {json.dumps(hit, ensure_ascii=False)}")
    return dict(sorted(geo.items())), missing


def main() -> int:
    places = json.loads(PLACES.read_text("utf-8"))
    items = [{**x, "places": places[x["id"]]} if x["id"] in places else x for x in json.loads(SUBS.read_text("utf-8"))]
    old = json.loads(GEO.read_text("utf-8")) if GEO.exists() else {}
    key = os.environ.get("KAKAO_REST_API_KEY", "").strip()
    if not key:
        print("KAKAO_REST_API_KEY 가 없어 저장된 좌표만 씁니다.", file=sys.stderr)
    geo, missing = update(items, old, Kakao(key) if key else None)
    GEO.write_text(json.dumps(geo, ensure_ascii=False, indent=1) + "\n", "utf-8")
    print(f"매물 좌표 {len(geo)}곳, 못 찾은 매물 {len(missing)}곳")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
