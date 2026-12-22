"""SH 장기전세 '최종 청약접수 결과' PDF → web/data/subscription_rates.json.

    python -m etl.subs_rates sh-longterm-jeonse-51 결과.pdf --title "장기전세 51차" --date 2026-09-18 --url https://...

회차 id 는 공고 id 와 같은 규칙('<시리즈>-<차수>')이다. 이미 있는 회차는 바꿔 쓴다.
행마다 인쇄된 경쟁률, 표의 총계와 맞지 않으면 저장하지 않는다. pdfplumber 가 필요하다(배포·수집에는 안 쓰므로 requirements 에 없음).
"""
import argparse
import json
import re
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "web/data/subscription_rates.json"


def _n(name, nums):
    return [f"{name} {i}단지" for i in nums]


# SH 가 지구 단위로 묶어 접수한 행 → 그 지구의 단지들 (공고문 '주택 위치 안내'의 소재지 표). 이름은 subscription_places.json 과 맞춘다.
GROUPS = {
    "세곡지구": ["강남신동아파밀리에2단지", "강남신동아파밀리에3단지", "세곡리엔파크4단지", "강남데시앙파크"],
    "세곡2보금자리지구": ["래미안포레", "강남한양수자인", "강남한신휴플러스6단지", "강남한신휴플러스8단지"],
    "강동권역 강일지구": _n("강일리버파크", (2, 3, 4, 6, 9, 10)),
    "강일2지구": _n("고덕리엔파크", (1, 2, 3)),
    "강동권역 강일2지구": _n("고덕리엔파크", (1, 2, 3)),
    "고덕강일2지구": _n("강동리버스트", (4, 6, 7, 8)),
    "마곡지구": _n("마곡엠밸리", (1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 14, 15)),
    "천왕지구": _n("천왕이펜하우스", (3, 4, 5, 6)),
    "천왕2지구": _n("천왕연지타운", (1, 2)),
    "상암2지구": _n("상암월드컵파크", (9, 10, 11, 12)),
    "마포권역 상암2지구": _n("상암월드컵파크", (9, 10, 11, 12)),
    "내곡보금자리지구": ["서초더샵포레", *_n("서초포레스타", (2, 3, 5, 6, 7))],
    "우면2지구": _n("서초네이처힐", (1, 2, 3, 5)),
    "마천지구": _n("송파파크데일", (1, 2)),
    "송파권역 마천지구": _n("송파파크데일", (1, 2)),
    "장지지구": _n("송파파인타운", (1, 6)),
    "신정3지구": _n("신정이펜하우스", (1, 2, 3, 4)),
    "양천권역 신정3지구": _n("신정이펜하우스", (1, 2, 3, 4)),
    "은평뉴타운 제1지구": ["상림마을6-1단지", "상림마을6-2단지", "상림마을6-4단지", *(f"상림마을7-{i}단지" for i in range(1, 6)), "상림마을8-1단지"],
    "은평뉴타운 제2지구": ["마고정3-1단지", "마고정3-2단지", "마고정3-3단지", "박석고개1-1단지", "박석고개1-3단지", "우물골2-1단지", "우물골2-2단지"],
    "은평3지구": ["구파발9-1단지", "구파발10-2단지", "구파발10-3단지"],
    "상계장암지구": _n("수락리버시티", (1, 2)),
    "신내3지구": ["신내데시앙포레", "신내우디안1단지"],
    # 서울리츠3호(114㎡)는 같은 지구라도 단지가 다르다
    "강동권역 강일지구/114": _n("강일리버파크", (2, 9, 10)),
    "강서권역 마곡지구/114": _n("마곡엠밸리", (2, 14)),
    "구로권역 천왕1지구/114": _n("천왕이펜하우스", (2, 3, 5)),
}
# 접수 결과의 이름 → 공고문의 단지 이름
ALIAS = {
    "천왕2지구2단지": "천왕연지타운 2단지", "마곡지구 9단지": "마곡엠밸리 9단지", "마곡지구 17단지": "마곡엠밸리 17단지",
    "세곡2지구3단지": "래미안포레", "발산지구3단지": "마곡수명산파크3단지",
}


def int_(s):
    s = re.sub(r"[\s,]", "", s or "")
    return 0 if s in ("", "-") else int(s)


def parse(tables):
    """표들(행 = 칸 문자열 목록) → (rows, 총계 (모집, 신청) 또는 None). 장기전세는 10칸, 미리내집은 7칸"""
    rows, total = [], None
    for t in tables:
        for raw in t:
            c = [re.sub(r"\n", "", x or "").strip() for x in raw]
            if len(c) == 10:
                name, area, kind, who, count, applied, printed = c[0], c[1], c[2], c[3], c[4], c[7], c[8]
            elif len(c) == 7:
                name, area, kind, who, count, applied, printed = c[0], c[1], "", "", c[3], c[5], c[6]
            else:
                raise ValueError(f"모르는 표 모양: {c}")
            if not re.search(r"\d", count):
                continue  # 머리글
            count, applied = int_(count), int_(applied)
            if not area:
                total = (count, applied)
                continue
            rate = float(re.sub(r"\s", "", printed))
            step = 0.1 if len(c) == 10 or rate < 2 else 1  # 미리내집은 정수로 반올림해 적는다
            if abs(applied / count - rate) >= step:  # 반올림·버림이 섞여 있다
                raise ValueError(f"경쟁률이 맞지 않음: {c}")
            rows.append(row(name, area, kind, who, count, applied))
    return rows, total


def row(name, area, kind, who, count, applied):
    base = re.sub(r"\(.*?\)", "", name).strip()
    label = f"{area}㎡" if area.isdigit() else area
    if kind == "우선":
        label += f" 우선 {who.replace(' ', '')}"
    elif kind == "주거약자":
        label += " 주거약자"
    out = {"name": re.sub(r"\((임대|잠실진주.*|청담삼익.*|은평3-12.*)\)", "", name).strip(), "type": label, "area": int(re.match(r"\d+", area)[0]),
           "count": count, "applied": applied}
    group = GROUPS.get(f"{base}/{area}") or GROUPS.get(base)
    places = group or ([base, ALIAS[base]] if base in ALIAS else [base])
    if places != [out["name"]]:
        out["places"] = places
    if group:
        out["group"] = True  # 여러 단지를 묶어 접수한 행
    rank = re.search(r"([\d,]+)순위", who)
    if rank:
        out["rank"] = rank[1].replace(",", "·") + "순위"
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("id")
    ap.add_argument("pdf")
    for k in ("title", "date", "url"):
        ap.add_argument(f"--{k}", required=True)
    a = ap.parse_args()
    import pdfplumber
    with pdfplumber.open(a.pdf) as d:
        rows, total = parse([t for p in d.pages for t in p.extract_tables()])
    got = (sum(r["count"] for r in rows), sum(r["applied"] for r in rows))
    if got != total:
        raise SystemExit(f"총계가 맞지 않음: 표 {total}, 합계 {got}")
    data = json.loads(OUT.read_text("utf-8")) if OUT.exists() else {}
    data[a.id] = {"title": a.title, "date": a.date, "url": a.url, "rows": rows}
    # 한 줄에 한 행: 고친 내용을 비교하기 쉽게
    rounds = []
    for k in sorted(data):
        meta = {x: v for x, v in data[k].items() if x != "rows"}
        body = ",\n".join("   " + json.dumps(r, ensure_ascii=False) for r in data[k]["rows"])
        rounds.append(f' {json.dumps(k)}: {json.dumps(meta, ensure_ascii=False)[:-1]}, "rows": [\n{body}\n  ]}}')
    OUT.write_text("{\n" + ",\n".join(rounds) + "\n}\n", "utf-8")
    print(f"{a.title}: {len(rows)}행, 모집 {got[0]:,} · 신청 {got[1]:,}")


if __name__ == "__main__":
    main()
