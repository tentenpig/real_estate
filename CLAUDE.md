# 작업 메모

구성·실행·배포는 README.md 참고. 이 저장소와 사이트는 공개이므로 개인 정보는 넣지 않는다.

## 청약 공고 (`web/subscriptions.html`)
BudgetBook 앱의 부동산 정보 기능을 옮겨 온 것(2026-12-22). 스크랩·숨기기는 기기별 저장(localStorage)으로 하기로 했다.

- "청약 정보 갱신해 줘" 요청: 정보를 찾아 `web/data/subscriptions.json`을 고치고 `python -m unittest tests.test_subscriptions`를
  통과시킨 뒤 기본 브랜치에 push하면 배포된다. 고친 항목은 `updated`(YYYY-MM-DD)를 바꾼다.
- 항목: id, kind(subscription 청약·rental 임대·public 공공사업·etc), title, dates[{label,date}], links[{label,url}],
  선택: region, summary, memo, address, mapQuery, noticeDate, noticeUrl, priceRange, units[{type,area,count,price}], facts[{label,value}], updated.
- id는 스크랩·숨기기의 키이므로 바꾸지 않는다.
- 출처가 공고문이 아닌 값(기사·블로그)은 facts/memo에 출처나 '확인 필요'를 밝힌다.
- 목록: 다가오는 일정 순, 모두 지난 항목은 빠지고 일정 미정은 맨 뒤. 달력·스크랩에는 지난 항목도 보인다.
- 지도는 네이버 지도 검색 링크만 쓴다. 단지명(mapQuery ?? title) 검색이 기본이고, 단지명이 안 잡히면 mapQuery에 등록된 이름을 넣는다.

### 공고문 찾기
세션 환경의 네트워크에서 www.applyhome.co.kr, www.i-sh.co.kr, www.myhome.go.kr, apply.lh.or.kr, www.elyes.co.kr 허용이 필요하다.

- 청약홈: 아파트 분양정보 목록(`/ai/aia/selectAPTLttotPblancListView.do`, 쿠키·브라우저 UA 필요)의 `data-hmno`로 상세
  `selectAPTLttotPblancDetail.do?houseManageNo=N&pblancNo=N` → 일정·주택형·공급금액(최고가)·'모집공고문 보기' PDF(static.applyhome.co.kr) 링크.
- SH: 주택임대 공고 목록(`brd/m_247/list.do?multi_itm_seq=2&srchWord=...`)의 getDetailView('seq') → `view.do?multi_itm_seq=2&seq=N`
  (첨부 PDF는 JS 다운로드라 공지 페이지를 noticeUrl로).
- 롯데 민간임대(엘리스): 모집공고 목록은 POST `/post/data/recruit/list`(i_iNowPageNo·i_iPageSize·searchKeyword, 쿠키 필요)
  → `nt_idx`로 `/post/recruit/detail?i_sNtCode=BHCT&nt_idx=...`. 본문은 이미지(`/getFile/...`).
