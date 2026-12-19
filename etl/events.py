"""분석 대상 이슈 목록.

날짜(effective)는 시장에 실제로 적용된 날(시행·효력 발생일)이고, announced는 발표일이다.
실거래 원장의 계약일과 비교하므로 '시행일 이후 계약'을 사후로 본다.

설계(design)
- did : 영향을 받은 집단(treated)과 받지 않은 비교 집단(control)을 나눠 차이의 차이로 효과를 잰다.
        집단은 자치구(gu)·법정동(dong)·직전 시세 가격대(price, 만원)로 정한다.
- its : 서울 전체에 동시에 적용돼 비교 집단이 없는 이슈. 직전 12개월 추세와 비교한 이탈만 본다.
        같은 시기의 다른 요인과 구분할 수 없으므로 인과 효과가 아니라 '시점의 변화'로만 읽는다.

kind: tighten(규제 강화) · loosen(규제 완화) · rate(금리) · supply(공급) · shock(거시·사회 충격)
"""
from __future__ import annotations

GANGNAM3 = ["11680", "11650", "11710"]          # 강남·서초·송파
GANGNAM3_YONGSAN = GANGNAM3 + ["11170"]
JAMSAMDAECHEONG = [("11710", "잠실동"), ("11680", "삼성동"), ("11680", "대치동"), ("11680", "청담동")]
SPECULATION_2017 = ["11680", "11650", "11710", "11740", "11170", "11200", "11350",
                    "11440", "11470", "11560", "11500"]
PRICE_CAP_2019 = (
    [("11680", d) for d in ["개포동", "대치동", "도곡동", "삼성동", "압구정동", "역삼동", "일원동", "청담동"]]
    + [("11710", d) for d in ["잠실동", "가락동", "마천동", "송파동", "신천동", "문정동", "방이동", "오금동"]]
    + [("11650", d) for d in ["잠원동", "반포동", "방배동", "서초동"]]
    + [("11740", d) for d in ["길동", "둔촌동"]]
    + [("11560", "여의도동"), ("11440", "아현동"), ("11170", "한남동"), ("11170", "보광동"), ("11200", "성수동1가")]
)
APGUJEONG_ETC_2021 = [("11680", "압구정동"), ("11560", "여의도동"), ("11470", "목동"), ("11470", "신정동"),
                      ("11200", "성수동1가"), ("11200", "성수동2가")]
PRICE_CAP_2019_GU = sorted({g for g, _ in PRICE_CAP_2019})

EOK = 10000  # 1억 = 10,000만원

EVENTS: list[dict] = [
    {"id": "2007-01-11", "effective": "2007-01-11", "announced": "2007-01-11", "kind": "tighten",
     "title": "1·11 대책", "desc": "민간택지 분양가상한제 확대, 투기지역 DTI 확대.",
     "design": {"type": "its"}},
    {"id": "2008-09-15", "effective": "2008-09-15", "announced": "2008-09-15", "kind": "shock",
     "title": "리먼 브라더스 파산", "desc": "글로벌 금융위기 본격화.",
     "design": {"type": "its"}},
    {"id": "2009-09-07", "effective": "2009-09-07", "announced": "2009-09-04", "kind": "tighten",
     "title": "DTI 수도권 확대", "desc": "강남3구에만 적용하던 DTI를 서울·수도권 전역으로 확대.",
     "design": {"type": "its"}},
    {"id": "2010-08-29", "effective": "2010-08-29", "announced": "2010-08-29", "kind": "loosen",
     "title": "8·29 DTI 한시 자율화", "desc": "무주택·1주택자 DTI를 금융회사 자율에 맡김(한시).",
     "design": {"type": "its"}},
    {"id": "2013-04-01", "effective": "2013-04-01", "announced": "2013-04-01", "kind": "loosen",
     "title": "4·1 부동산 대책", "desc": "생애최초·신규 주택 양도세·취득세 감면.",
     "design": {"type": "its"}},
    {"id": "2014-08-01", "effective": "2014-08-01", "announced": "2014-07-24", "kind": "loosen",
     "title": "LTV 70%·DTI 60% 완화", "desc": "주택담보대출 규제를 전국 단일 기준으로 완화. 한 달 뒤 9·1 대책(재건축 연한 단축)이 이어짐.",
     "design": {"type": "its"}},
    {"id": "2017-08-03", "effective": "2017-08-03", "announced": "2017-08-02", "kind": "tighten",
     "title": "8·2 대책 (투기지역 지정)",
     "desc": "서울 전역을 투기과열지구로, 그중 11개 구를 투기지역으로 지정. 투기지역은 주택담보대출 가구당 1건 제한 등 추가 규제.",
     "design": {"type": "did", "treated": {"gu": SPECULATION_2017}, "control": {"not_gu": SPECULATION_2017},
                "treated_label": "투기지역 11개 구", "control_label": "나머지 14개 구 (투기과열지구만)"},
     "sources": ["https://www.korea.kr/briefing/policyBriefingView.do?newsId=148840571"]},
    {"id": "2018-09-14", "effective": "2018-09-14", "announced": "2018-09-13", "kind": "tighten",
     "title": "9·13 대책", "desc": "종합부동산세 강화, 다주택자 규제지역 주택담보대출 금지.",
     "design": {"type": "its"}},
    {"id": "2019-11-08", "effective": "2019-11-08", "announced": "2019-11-06", "kind": "tighten",
     "title": "분양가상한제 27개 동 지정",
     "desc": "민간택지 분양가상한제를 서울 27개 동에 적용(관보 게재 11월 8일). 기존 아파트가 아니라 새로 분양하는 아파트의 분양가를 묶는 규제.",
     "design": {"type": "did", "treated": {"dong": PRICE_CAP_2019},
                "control": {"gu": PRICE_CAP_2019_GU, "not_dong": PRICE_CAP_2019},
                "treated_label": "지정된 27개 동", "control_label": "같은 8개 구의 나머지 동"},
     "sources": ["https://www.newsis.com/view/NISX20191106_0000821419"]},
    {"id": "2019-12-17", "effective": "2019-12-17", "announced": "2019-12-16", "kind": "tighten",
     "title": "12·16 대책 (15억 초과 대출 금지)",
     "desc": "투기·투기과열지구에서 시가 15억 원 초과 아파트의 주택담보대출을 금지하고 9억 초과분 LTV를 20%로 낮춤.",
     "design": {"type": "did", "treated": {"price_min": 15 * EOK}, "control": {"price_max": 9 * EOK},
                "treated_label": "직전 시세 15억 초과", "control_label": "직전 시세 9억 이하"}},
    {"id": "2020-03-16", "effective": "2020-03-16", "announced": "2020-03-16", "kind": "rate",
     "title": "코로나19 · 기준금리 0.75% 긴급 인하", "desc": "팬데믹 확산과 함께 기준금리를 1.25%에서 0.75%로 인하(5월 0.5%).",
     "design": {"type": "its"}},
    {"id": "2020-06-23", "effective": "2020-06-23", "announced": "2020-06-17", "kind": "tighten",
     "title": "잠실·삼성·대치·청담 토지거래허가구역",
     "desc": "6·17 대책 후속으로 4개 동을 토지거래허가구역으로 지정. 실거주 목적이 아니면 매수 불가(갭투자 차단).",
     "design": {"type": "did", "treated": {"dong": JAMSAMDAECHEONG},
                "control": {"gu": ["11680", "11650", "11710"], "not_dong": JAMSAMDAECHEONG},
                "treated_label": "잠실·삼성·대치·청담", "control_label": "강남3구의 나머지 동"}},
    {"id": "2020-07-10", "effective": "2020-07-10", "announced": "2020-07-10", "kind": "tighten",
     "title": "7·10 대책 · 임대차 3법", "desc": "다주택자 취득세·종부세·양도세 중과. 7월 31일 계약갱신청구권·전월세상한제 시행.",
     "design": {"type": "its"}},
    {"id": "2021-04-27", "effective": "2021-04-27", "announced": "2021-04-21", "kind": "tighten",
     "title": "압구정·여의도·목동·성수 토지거래허가구역",
     "desc": "재건축 기대가 큰 4개 지역을 토지거래허가구역으로 지정. 실제 지정은 동 전체가 아니라 아파트지구·재건축 단지 위주라, 동 단위로 잡은 이 분석은 효과를 작게 볼 수 있음.",
     "design": {"type": "did", "treated": {"dong": APGUJEONG_ETC_2021},
                "control": {"not_dong": APGUJEONG_ETC_2021 + JAMSAMDAECHEONG},
                "treated_label": "압구정·여의도·목동·신정·성수1·2가", "control_label": "서울 나머지 (기존 허가구역 제외)"}},
    {"id": "2021-08-26", "effective": "2021-08-26", "announced": "2021-08-26", "kind": "rate",
     "title": "기준금리 인상 시작", "desc": "0.5%에서 0.75%로 인상하며 금리 인상기 시작.",
     "design": {"type": "its"}},
    {"id": "2022-07-13", "effective": "2022-07-13", "announced": "2022-07-13", "kind": "rate",
     "title": "빅스텝 (기준금리 2.25%)", "desc": "사상 첫 0.5%p 인상.",
     "design": {"type": "its"}},
    {"id": "2022-09-28", "effective": "2022-09-28", "announced": "2022-09-28", "kind": "shock",
     "title": "레고랜드 사태", "desc": "강원도의 레고랜드 채무 보증 거부로 단기자금시장 경색.",
     "design": {"type": "its"}},
    {"id": "2023-01-05", "effective": "2023-01-05", "announced": "2023-01-03", "kind": "loosen",
     "title": "1·3 대책 (규제지역 해제)",
     "desc": "강남·서초·송파·용산을 뺀 서울 21개 구를 투기과열지구·조정대상지역에서 해제.",
     "design": {"type": "did", "treated": {"not_gu": GANGNAM3_YONGSAN}, "control": {"gu": GANGNAM3_YONGSAN},
                "treated_label": "해제된 21개 구", "control_label": "강남3구·용산 (규제 유지)"}},
    {"id": "2023-01-30", "effective": "2023-01-30", "announced": "2023-01-12", "kind": "loosen",
     "title": "특례보금자리론 출시", "desc": "9억 이하 주택에 소득 제한 없는 고정금리 정책대출(1년 한시).",
     "design": {"type": "did", "treated": {"price_max": 9 * EOK}, "control": {"price_min": 12 * EOK},
                "treated_label": "직전 시세 9억 이하", "control_label": "직전 시세 12억 초과"}},
    {"id": "2024-09-01", "effective": "2024-09-01", "announced": "2024-08-20", "kind": "tighten",
     "title": "스트레스 DSR 2단계", "desc": "주택담보대출 한도 산정에 가산금리를 더해 대출 한도 축소.",
     "design": {"type": "its"}},
    {"id": "2024-10-11", "effective": "2024-10-11", "announced": "2024-10-11", "kind": "rate",
     "title": "기준금리 인하 시작", "desc": "3.5%에서 3.25%로 인하. 2025년 5월까지 2.5%로 내림.",
     "design": {"type": "its"},
     "sources": ["https://www.newsis.com/view/NISX20241011_0002916745"]},
    {"id": "2025-02-13", "effective": "2025-02-13", "announced": "2025-02-12", "kind": "loosen",
     "title": "잠실·삼성·대치·청담 허가구역 해제",
     "desc": "4개 동 아파트 305곳 중 291곳의 토지거래허가를 해제(재건축 14곳은 유지). 한 달여 뒤 재지정.",
     "design": {"type": "did", "treated": {"dong": JAMSAMDAECHEONG},
                "control": {"gu": ["11680", "11650", "11710"], "not_dong": JAMSAMDAECHEONG},
                "treated_label": "잠실·삼성·대치·청담", "control_label": "강남3구의 나머지 동",
                "post": 1},
     "sources": ["https://mobile.newsis.com/view/NISX20250212_0003062984"]},
    {"id": "2025-03-24", "effective": "2025-03-24", "announced": "2025-03-19", "kind": "tighten",
     "title": "강남3구·용산 전역 토지거래허가구역",
     "desc": "강남·서초·송파·용산의 아파트 전체를 토지거래허가구역으로 지정. 마포·성동 등 인근으로 수요가 옮겨 갔다는 보도가 많아, 비교 집단도 영향을 받았을 수 있음.",
     "design": {"type": "did", "treated": {"gu": GANGNAM3_YONGSAN}, "control": {"not_gu": GANGNAM3_YONGSAN},
                "treated_label": "강남3구·용산", "control_label": "나머지 21개 구"},
     "sources": ["https://www.newsis.com/view/NISX20250319_0003104423"]},
    {"id": "2025-06-28", "effective": "2025-06-28", "announced": "2025-06-27", "kind": "tighten",
     "title": "6·27 대출 규제", "desc": "수도권·규제지역 주택담보대출 한도를 6억 원으로 제한, 다주택자 주담대 금지.",
     "design": {"type": "did", "treated": {"price_min": 12 * EOK, "price_max": 15 * EOK},
                "control": {"price_max": 8 * EOK},
                "treated_label": "직전 시세 12억~15억 (6억 넘게 빌리던 층)", "control_label": "직전 시세 8억 이하"},
     "sources": ["https://m.korea.kr/news/policyNewsView.do?newsId=148945077"]},
    {"id": "2025-10-16", "effective": "2025-10-16", "announced": "2025-10-15", "kind": "tighten",
     "title": "10·15 대책 (서울 전역 규제)",
     "desc": "서울 전역을 투기과열지구·조정대상지역·토지거래허가구역(10월 20일)으로 지정하고, 15억 초과 주택의 대출 한도를 4억(25억 초과는 2억)으로 축소.",
     "design": {"type": "did", "treated": {"price_min": 15 * EOK}, "control": {"price_max": 9 * EOK},
                "treated_label": "직전 시세 15억 초과 (대출 한도 축소)", "control_label": "직전 시세 9억 이하"},
     "sources": ["https://www.hankyung.com/article/2025101510291"]},
    {"id": "2026-01-29", "effective": "2026-01-29", "announced": "2026-01-29", "kind": "supply",
     "title": "1·29 수도권 공급 대책", "desc": "서울·수도권 도심 주택 6만 호 신속 공급 방안.",
     "design": {"type": "its"},
     "sources": ["https://v.daum.net/v/20260129154202869"]},
    {"id": "2026-08-13", "effective": "2026-08-13", "announced": "2026-08-13", "kind": "supply",
     "title": "8·13 공급 대책", "desc": "민간 정비사업 인센티브로 2030년까지 도심 주택 약 23만 호 착공 지원.",
     "design": {"type": "its"},
     "sources": ["https://www.fnnews.com/news/202608171313105421"]},
]
