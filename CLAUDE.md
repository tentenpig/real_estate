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
- 매물 지도: 한 공고에 단지가 여럿이면 `web/data/subscription_places.json`의 `공고 id: [{name,address,units,note?,query?}]`에 단지별로 넣는다.
  여기에 없는 공고는 `address` 하나를 매물로 찍고, 둘 다 없으면 지도에 안 나온다. `address`는 시·도부터 지번·도로명까지(시·군·구는 필수).
  모집 세대수는 항상 보여야 한다: 단지별 수가 공고문에 없으면 count 대신 `shared:{count,with}`에 묶음 합계와 묶음 이름('세곡지구 4개 단지')을 넣는다.
  같은 단지의 주택형끼리 합계(대학생·청년 등)면 `units:true`도 넣는다.
- 좌표는 `web/data/subscription_geo.json`. 손으로 쓰지 않는다. 푸시하면 배포 작업이 새 매물만 `etl/subs_geo.py`로 채우고, 주간 갱신 때 커밋된다.
- SH 장기전세 공고문 PDF: '공급현황' 표에 단지별 면적·세대수·전세금, 뒤쪽 '소재지' 표에 주소가 있다(pdfplumber로 표 추출 가능).
  표의 '계'와 뽑은 세대수 합이 맞는지 확인한다.
- 지난 회차 경쟁률은 `web/data/subscription_rates.json`(회차 id = 공고 id 규칙 `<시리즈>-<차수>`). 손으로 쓰지 않고 `etl/subs_rates.py`로
  SH '최종 청약접수 결과' PDF에서 만든다(사용법은 파일 머리말, pdfplumber 필요). 새 차수의 접수 결과가 나오면 추가한다. 순위별 중간 결과가 아닌 '최종'만 쓴다.
  지구로 묶어 접수한 행과 이름이 다른 단지는 스크립트의 GROUPS·ALIAS로 단지에 연결한다. 이름이 비슷해도 주소가 다르면 연결하지 않는다.
- 네이버 지도는 검색 링크로만 쓴다. 단지명(mapQuery ?? title) 검색이 기본이고, 단지명이 안 잡히면 mapQuery에 등록된 이름을 넣는다.

### 공고문 찾기
세션 환경의 네트워크에서 www.applyhome.co.kr, www.i-sh.co.kr, www.myhome.go.kr, apply.lh.or.kr, www.elyes.co.kr 허용이 필요하다.

- 청약홈: 아파트 분양정보 목록(`/ai/aia/selectAPTLttotPblancListView.do`, 쿠키·브라우저 UA 필요)의 `data-hmno`로 상세
  `selectAPTLttotPblancDetail.do?houseManageNo=N&pblancNo=N` → 일정·주택형·공급금액(최고가)·'모집공고문 보기' PDF(static.applyhome.co.kr) 링크.
- SH: 주택임대 공고 목록(`brd/m_247/list.do?multi_itm_seq=2&srchWord=...`)의 getDetailView('seq') → `view.do?multi_itm_seq=2&seq=N`
  (공지 페이지를 noticeUrl로). 목록 검색은 srchTp=0을 함께 POST해야 된다.
  첨부 PDF: `/app/com/file/innoFD.do?brdId=GS0401&seq=N&fileTp=A&fileSeq=1`(Referer 필요).
- 롯데 민간임대(엘리스): 모집공고 목록은 POST `/post/data/recruit/list`(i_iNowPageNo·i_iPageSize·searchKeyword, 쿠키 필요)
  → `nt_idx`로 `/post/recruit/detail?i_sNtCode=BHCT&nt_idx=...`. 본문은 이미지(`/getFile/...`).
