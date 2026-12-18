"""국토교통부 아파트 매매 실거래가 공개 API 클라이언트.

- 상세 자료(기본값): RTMSDataSvcAptTradeDev — 단지 일련번호·도로명주소·등기일자·매수/매도자 구분 포함
- 기본 자료        : RTMSDataSvcAptTrade
환경변수 DATA_GO_KR_APT_API=basic 으로 기본 자료를 쓸 수 있다. 요청 단위는
(자치구 LAWD_CD, 계약년월 DEAL_YMD) 이며 2006년 1월부터 제공된다.
"""
from __future__ import annotations

import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass

ENDPOINTS = {
    "detail": "https://apis.data.go.kr/1613000/RTMSDataSvcAptTradeDev/getRTMSDataSvcAptTradeDev",
    "basic": "https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade",
}
PAGE_SIZE = 1000

# 저장 컬럼 순서 (data/trades/YYYY.csv.gz)
FIELDS = [
    "sgg_cd", "ym", "day", "dong", "jibun", "apt_name", "area_m2", "floor",
    "build_year", "price", "deal_kind", "cancel",
    # 상세 자료에만 있는 항목 (기본 자료로 받으면 빈 값)
    "apt_seq", "road_name", "rgst_date", "buyer", "seller",
]


class ApiError(RuntimeError):
    pass


class QuotaExceeded(ApiError):
    pass


class NetworkError(ApiError):
    """재시도 후에도 응답이 없음 (시간 초과 등). 해당 구·월만 건너뛰고 다음 실행에서 다시 받는다."""


@dataclass
class Page:
    rows: list[dict]
    total: int


# 신규(영문 태그) / 구버전(한글 태그) 응답을 모두 읽는다.
_TAGS = {
    "dong": ("umdNm", "법정동"),
    "jibun": ("jibun", "지번"),
    "apt_name": ("aptNm", "아파트"),
    "area_m2": ("excluUseAr", "전용면적"),
    "floor": ("floor", "층"),
    "build_year": ("buildYear", "건축년도"),
    "price": ("dealAmount", "거래금액"),
    "year": ("dealYear", "년"),
    "month": ("dealMonth", "월"),
    "day": ("dealDay", "일"),
    "deal_kind": ("dealingGbn", "거래유형"),
    "cancel": ("cdealType", "해제여부"),
    "apt_seq": ("aptSeq",),
    "road_name": ("roadNm",),
    "road_bonbun": ("roadNmBonbun",),
    "road_bubun": ("roadNmBubun",),
    "rgst_date": ("rgstDate",),
    "buyer": ("buyerGbn",),
    "seller": ("slerGbn",),
}


def _road(item: ET.Element) -> str:
    name = _get(item, "road_name")
    if not name:
        return ""
    bon = _get(item, "road_bonbun").lstrip("0")
    bu = _get(item, "road_bubun").lstrip("0")
    return f"{name} {bon}{'-' + bu if bu else ''}".strip()


def _get(item: ET.Element, key: str) -> str:
    for tag in _TAGS[key]:
        el = item.find(tag)
        if el is not None and el.text is not None:
            return el.text.strip()
    return ""


def parse_page(xml_text: str, sgg_cd: str, ym: str) -> Page:
    root = ET.fromstring(xml_text)
    # 게이트웨이 오류 (인증키 오류, 호출 한도 초과 등)
    reason = root.findtext(".//returnReasonCode")
    if reason:
        msg = root.findtext(".//returnAuthMsg") or root.findtext(".//errMsg") or ""
        if reason == "22":
            raise QuotaExceeded(f"일일 호출 한도 초과: {msg}")
        raise ApiError(f"API 오류 {reason}: {msg}")
    code = (root.findtext(".//header/resultCode") or "").strip()
    if code not in ("00", "000"):
        msg = root.findtext(".//header/resultMsg") or ""
        if code == "22":
            raise QuotaExceeded(f"일일 호출 한도 초과: {msg}")
        raise ApiError(f"API 오류 {code}: {msg}")

    rows = []
    for item in root.iter("item"):
        price = _get(item, "price").replace(",", "")
        area = _get(item, "area_m2")
        if not price or not area:
            continue
        rows.append({
            "sgg_cd": sgg_cd,
            "ym": ym,
            "day": _get(item, "day"),
            "dong": _get(item, "dong"),
            "jibun": _get(item, "jibun"),
            "apt_name": _get(item, "apt_name"),
            "area_m2": area,
            "floor": _get(item, "floor"),
            "build_year": _get(item, "build_year"),
            "price": price,  # 만원
            "deal_kind": _get(item, "deal_kind"),
            "cancel": "1" if _get(item, "cancel").upper() == "O" else "0",
            "apt_seq": _get(item, "apt_seq"),
            "road_name": _road(item),
            "rgst_date": _get(item, "rgst_date"),
            "buyer": _get(item, "buyer"),
            "seller": _get(item, "seller"),
        })
    total = int((root.findtext(".//body/totalCount") or "0").strip() or 0)
    return Page(rows, total)


class Client:
    def __init__(self, service_key: str, pause: float = 0.05, retries: int = 5, kind: str = "detail",
                 timeout: float = 60):
        self.timeout = timeout
        self.endpoint = ENDPOINTS[kind]
        # 포털의 'Encoding' 키를 넣어도 동작하도록 한 번 디코딩한다.
        self.key = urllib.parse.unquote(service_key.strip())
        self.pause = pause
        self.retries = retries
        self.calls = 0

    def _request(self, params: dict) -> str:
        query = urllib.parse.urlencode({"serviceKey": self.key, **params})
        url = f"{self.endpoint}?{query}"
        last: Exception | None = None
        for attempt in range(self.retries):
            try:
                self.calls += 1
                with urllib.request.urlopen(url, timeout=self.timeout) as resp:
                    body = resp.read().decode("utf-8")
                time.sleep(self.pause)
                return body
            except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
                last = e
                time.sleep(min(60, 3 * 2 ** attempt))
        raise NetworkError(f"요청 실패: {last}")

    def fetch_month(self, sgg_cd: str, ym: str) -> list[dict]:
        rows: list[dict] = []
        page_no = 1
        while True:
            text = self._request({
                "LAWD_CD": sgg_cd, "DEAL_YMD": ym,
                "pageNo": page_no, "numOfRows": PAGE_SIZE,
            })
            page = parse_page(text, sgg_cd, ym)
            rows.extend(page.rows)
            if not page.rows or len(rows) >= page.total:
                return rows
            page_no += 1
