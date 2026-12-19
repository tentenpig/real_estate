# 서울 아파트 시세 지도

서울 아파트 매매 시세를 2006년부터 현재까지 실제 지도 위에서 연도별로 살펴보는 페이지입니다.
타임라인을 옮기거나 ▶ 재생하면 연도별 평당 중위가·전년 대비 변동률·거래량이 지도에 표시됩니다.

확대 정도에 따라 보이는 단위가 바뀝니다.

| 지도 배율 | 표시 | 누르면 |
|---|---|---|
| 서울 전체 (줌 13 미만) | 자치구별 색칠 | 그 구로 확대 + 구 추이·법정동 순위 |
| 구 단위 (줌 13~15) | 법정동별 원 (크기 = 거래량) | 그 동으로 확대 + 동 추이·단지 순위 |
| 동네 단위 (줌 15 이상) | 단지별 점, 줌 16부터 가격 라벨 | 단지 추이(단지·구·서울 비교) + 최근 거래 |

상단 검색창에 단지명을 입력하면 해당 단지로 이동합니다.

## 구성

```
etl/                 수집·가공 파이프라인 (수집·집계는 표준 라이브러리만, 분석은 numpy)
  api.py             국토교통부 아파트 매매 실거래가 API 클라이언트
  store.py           거래 원장 저장 + 수집 기록 / '확정' 판단
  collect.py         수집기 CLI
  geocode.py         단지 좌표 수집 (카카오 로컬 API)
  kapt.py            단지 세대수·동수 수집 (공동주택 단지 목록·기본 정보 API)
  build.py           원장 → 웹용 집계(web/data/seoul.json, complexes.json)
  events.py          분석할 이슈 목록 (시행일, 영향·비교 집단)
  analysis.py        품질 보정 가격지수 + 이슈별 이벤트 스터디 → web/data/analysis.json
data/
  trades/YYYY.csv.gz 연도별 실거래 원장 (거래 1건 = 1행, 계약년월 기준)
  fetch_log.csv      (자치구, 년월)별 마지막 수집일
  complexes_geo.csv  단지별 좌표 (한 번 받으면 다시 호출하지 않음)
web/                 정적 페이지: index.html(시세 지도), analysis.html(이슈 분석)
.github/workflows/update-data.yml  주간 자동 갱신
.github/workflows/pages.yml        web/ 를 GitHub Pages로 배포
```

### 데이터를 언제 다시 읽는가

- **과거 데이터는 한 번만 받습니다.** 수집 결과는 `data/trades/`에 그대로 쌓이고, 다시 호출하지 않습니다.
- 실거래 신고 기한은 계약 후 30일이고 이후 해제·정정 신고가 붙기 때문에, **계약월이 끝나고 3개월이
  지난 뒤에 받은 데이터만 '확정'**으로 봅니다. 확정 전인 최근 몇 달은 실행할 때마다 다시 받아 덮어씁니다.
- GitHub Actions가 **매주 월요일 06:17(KST)** 에 이 갱신을 돌리고, 바뀐 내용이 있으면 커밋합니다.
- 하루 호출 한도에 걸려 중간에 멈추면 받은 데이터까지 저장하고, 다음 실행에서 이어서 진행합니다.
- 단지 좌표도 같은 방식입니다. 새로 거래가 잡힌 단지만 좌표를 받고, 한 번 받은 단지는 다시 호출하지 않습니다.

### 지표

| 지표 | 정의 |
|---|---|
| 평당 중위가 | 거래가 ÷ 전용면적 × 3.3058 의 중위값 (만원/3.3㎡) |
| 전년 대비 | 평당 중위가의 전년 대비 변화율 |
| 거래량 | 해제 신고되지 않은 매매 건수 |

해제 신고된 거래는 제외합니다. 표본이 적은 칸(자치구 5건 미만, 법정동 3건 미만)은 비워 두고 지도에서
회색으로 표시합니다. 단지는 1건이라도 실거래가 있으면 표시합니다.
중위가는 그 해에 **거래된 단지 구성**에 따라 달라지므로(예: 신축 대단지 입주가 몰린 해), 동일 주택의
가격 변화를 뜻하는 지수와는 다릅니다. 원장에 단지·면적·층·건축년도가 모두 남아 있어 이후 분석에서
반복매매지수 같은 보정 지표로 확장할 수 있습니다.

## 데이터 수집 설정

1. [공공데이터포털](https://www.data.go.kr)에서 **「국토교통부_아파트 매매 실거래가 상세 자료」** 활용 신청 →
   승인 후 마이페이지에서 일반 인증키(Decoding) 복사
   - 상세 자료에는 단지 일련번호·도로명주소·등기일자·매수/매도자 구분이 더 들어 있어 기본값으로 씁니다.
   - 기본 자료(「아파트 매매 실거래가 자료」)만 신청했다면 저장소 Variables에 `DATA_GO_KR_APT_API=basic` 을 추가하세요.
2. [카카오 개발자](https://developers.kakao.com)에서 앱을 만들고 **REST API 키** 복사 (단지 좌표용, 무료)
3. GitHub 저장소 **Settings → Secrets and variables → Actions → New repository secret**
   - `DATA_GO_KR_SERVICE_KEY`: 공공데이터포털 인증키
   - `KAKAO_REST_API_KEY`: 카카오 REST API 키 (없으면 단지 단계만 비어 있고 나머지는 동작)
4. **Actions → 실거래가 데이터 갱신 → Run workflow** 로 최초 백필 실행 (시작 년월 `200601`)
   - 25개 구 × 약 250개월 ≈ 6,300회 호출. 개발계정 일 10,000회 한도 안에서 한 번에 끝나는 분량입니다.

로컬에서 직접 돌릴 때:

```bash
export DATA_GO_KR_SERVICE_KEY='발급받은 인증키'
```

```bash
python -m etl.collect --start 200601
```

```bash
export KAKAO_REST_API_KEY='카카오 REST API 키'
```

```bash
python -m etl.geocode
```

```bash
python -m etl.build
```

### 단지 조건 필터 (연식, 세대수)

지도 위의 필터로 연식(준공 후 경과 연수)과 세대수 조건에 맞는 단지만 볼 수 있습니다. 필터를 켜면 서울·자치구·법정동 값도
조건에 맞는 단지만으로 다시 계산합니다(단지별 연간 중위가를 거래 건수로 가중한 중위값, 근사).

세대수는 실거래 자료에 없어 공공데이터포털의 **국토교통부_공동주택 단지 목록제공 서비스**와
**국토교통부_공동주택 기본 정보제공 서비스**에서 받습니다(같은 인증키, API마다 활용신청 필요).
K-apt에 등록된 단지(관리 의무 단지, 대략 150세대 이상)만 세대수가 있습니다.

## 페이지 보기

```bash
python -m http.server 8000 -d web
```

브라우저에서 <http://localhost:8000> 을 엽니다.

### GitHub Pages

`.github/workflows/pages.yml`이 `web/` 폴더를 GitHub Pages에 배포합니다. `web/`이 바뀌어 푸시될 때와 주간 데이터 갱신이 끝난 뒤에 다시 배포합니다.
처음 한 번 저장소 Settings → Pages → Build and deployment → Source를 **GitHub Actions**로 바꿔야 합니다.
(비공개 저장소의 Pages는 GitHub 유료 플랜에서만 됩니다.)

### 카카오맵

`web/config.js`에 카카오 **JavaScript 키**가 있으면 카카오맵을, 없거나 불러오지 못하면 Leaflet + CARTO 지도를 씁니다(`web/mapview.js`).

1. [카카오 개발자 콘솔](https://developers.kakao.com) → 내 애플리케이션 → 앱 키에서 **JavaScript 키**를 확인합니다(REST API 키와 다름).
2. 같은 앱의 플랫폼 → Web → 사이트 도메인에 `https://tentenpig.github.io`를 등록합니다(로컬에서 볼 때는 `http://localhost:8000`도).
3. 저장소 Settings → Secrets and variables → Actions → **Variables** 탭에 `KAKAO_JS_KEY`를 추가합니다. 배포 때 `config.js`에 들어갑니다.

JavaScript 키는 원래 페이지 코드에 드러나는 키이고, 등록한 도메인에서만 동작합니다.

## 테스트

```bash
python -m unittest -v
```

## 출처

- 실거래 자료: 국토교통부 아파트 매매 실거래가 공개 API (공공데이터포털)
- 자치구 경계: 통계청 2013 행정구역, [southkorea/seoul-maps](https://github.com/southkorea/seoul-maps) (Apache 2.0)
- 단지 위치: 카카오 로컬 API (주소 → 좌표)
- 배경 지도: © OpenStreetMap 기여자, © CARTO ([Leaflet](https://leafletjs.com) 1.9.4, BSD-2)
- 차트: [D3.js](https://d3js.org) v7.9.2 (ISC)

## 가격 변동 요인 분석 (`analysis.html`)

정책·금리·사회적 사건이 실제로 가격과 거래량을 바꿨는지 봅니다. 지도 페이지 오른쪽 위 '이슈 분석'에서 들어갑니다.

- **가격지수**: 중위가는 그 달에 어떤 집이 팔렸는지에 따라 움직입니다(예: 규제로 강남 거래가 줄면 집값과 무관하게 중위가가 내려감).
  그래서 같은 단지·같은 전용면적의 재거래로 만든 지수를 씁니다. `log(㎡당 가격) = 집 고정효과 + 월 효과`.
- **이중차분(이벤트 스터디)**: 영향을 받은 집단(자치구·법정동·직전 시세 가격대)과 비교 집단의 시행 전후 12개월 가격 차이.
  단지 단위 군집 강건 표준오차, 시행 전 추세를 연장한 '추세 보정' 값, 1년 앞당긴 가짜 시점의 '위약 검정'을 함께 봅니다.
- **추세 대비**: 서울 전체에 한꺼번에 적용된 이슈(금리 등)는 비교 집단이 없어 직전 1년 추세와의 차이만 보여 주며, 인과 효과로 읽지 않습니다.
- 이슈를 추가하려면 `etl/events.py`에 항목을 넣고 `python -m etl.analysis`를 실행합니다. 주간 자동 갱신에서도 다시 계산됩니다.

```bash
pip install -r requirements.txt
python -m etl.analysis
```
