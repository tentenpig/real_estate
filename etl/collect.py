"""실거래가 수집기.

  python -m etl.collect --start 200601          # 최초 1회 과거 데이터 적재(백필)
  python -m etl.collect                         # 정기 실행: 미수집·미확정 월만 갱신

인증키는 환경변수 DATA_GO_KR_SERVICE_KEY 로 받는다 (data.go.kr '국토교통부_아파트 매매 실거래가 자료').
이미 '확정'으로 수집된 (구, 월)은 다시 호출하지 않으므로, 하루 호출 한도에 걸려 중간에 멈춰도
다음 실행에서 이어서 진행된다.
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from datetime import date

from . import store
from .api import ApiError, Client, NetworkError, QuotaExceeded
from .regions import SEOUL_GU


def plan(log: dict, start: str, end: str, gus=SEOUL_GU) -> list[tuple[str, str]]:
    todo = [
        (g, ym)
        for ym in store.month_range(start, end)
        for g in gus
        if not store.is_final(ym, (log.get((g, ym)) or {}).get("fetched_at"))
    ]
    # 최신 월부터: 정기 실행에서 최근 데이터가 가장 먼저 갱신되도록.
    todo.sort(key=lambda k: (k[1], k[0]), reverse=True)
    return todo


MAX_CONSECUTIVE_FAILS = 15


def run(client, todo, log, max_calls: int, flush_every: int = 100, max_minutes: float | None = None) -> int:
    deadline = time.monotonic() + max_minutes * 60 if max_minutes else None
    batch: dict = {}
    done = 0
    fails = consecutive = 0
    stamp = store.today()

    def flush():
        if batch:
            store.replace_months(batch)
            store.save_log(log)
            batch.clear()

    try:
        for g, ym in todo:
            if client.calls >= max_calls:
                print(f"호출 예산({max_calls}) 소진 — 다음 실행에서 이어서 진행합니다.")
                break
            if deadline and time.monotonic() > deadline:
                # 워크플로 실행 제한에 걸려 강제 종료되면 받은 데이터까지 잃으므로 스스로 멈춘다.
                print(f"시간 예산({max_minutes:g}분) 소진 — 받은 데이터를 저장하고, 다음 실행에서 이어서 진행합니다.")
                break
            try:
                rows = client.fetch_month(g, ym)
            except NetworkError as e:
                # 이 구·월은 기록하지 않고 넘어간다 → 다음 실행에서 다시 시도
                fails += 1
                consecutive += 1
                print(f"  건너뜀 {ym} {SEOUL_GU[g]}: {e}", flush=True)
                if consecutive >= MAX_CONSECUTIVE_FAILS:
                    print(f"연속 {consecutive}회 실패 — API 서버 문제로 보고 중단합니다.")
                    break
                continue
            consecutive = 0
            batch[(g, ym)] = rows
            log[(g, ym)] = {"sgg_cd": g, "ym": ym, "n": str(len(rows)), "fetched_at": stamp}
            done += 1
            if done % 25 == 0:
                print(f"  {done}/{len(todo)}  {ym} {SEOUL_GU[g]}  {len(rows)}건  (호출 {client.calls})", flush=True)
            if len(batch) >= flush_every:
                flush()
    except QuotaExceeded as e:
        print(f"중단: {e}")
    finally:
        flush()
    if fails:
        print(f"응답 없음으로 건너뛴 구·월 {fails}개 — 다음 실행에서 다시 받습니다.")
    return done


def check() -> int:
    key = os.environ.get("DATA_GO_KR_SERVICE_KEY")
    if not key:
        print("✗ DATA_GO_KR_SERVICE_KEY 가 비어 있습니다 (Secrets 이름 확인).")
        return 2
    kind = os.environ.get("DATA_GO_KR_APT_API", "detail")
    ym = store.add_months(date.today().strftime("%Y%m"), -1)
    client = Client(key, kind=kind)
    print(f"키 길이 {len(key.strip())}자, API {'상세' if kind == 'detail' else '기본'} 자료, 강남구 {ym} 조회")
    try:
        rows = client.fetch_month("11680", ym)
    except ApiError as e:
        print(f"✗ 실거래가 API 호출 실패: {e}")
        if "SERVICE_KEY_IS_NOT_REGISTERED" in str(e):
            print("  → 키가 틀렸거나, 활용 승인 직후라 아직 반영 전입니다(보통 1~2시간).")
        return 1
    print(f"✓ 실거래가 API 정상: {len(rows)}건")
    for r in rows[:3]:
        print(f"  {r['ym']}{int(r['day'] or 0):02d} {r['dong']} {r['apt_name']} {r['area_m2']}㎡ {r['price']}만원"
              f" (단지번호 {r['apt_seq'] or '없음'})")
    if rows and not any(r["apt_seq"] for r in rows):
        print("  ! 단지 일련번호가 없습니다: 상세 자료가 아니라 기본 자료 응답입니다.")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--start", default=None, help="수집 시작 년월 YYYYMM (기본: 원장의 가장 이른 월, 없으면 200601)")
    ap.add_argument("--end", default=date.today().strftime("%Y%m"), help="수집 종료 년월 YYYYMM (기본: 이번 달)")
    ap.add_argument("--max-calls", type=int, default=9000, help="이번 실행의 API 호출 상한 (개발계정 일 10,000회)")
    ap.add_argument("--max-minutes", type=float, default=None, help="이번 실행의 수집 시간 상한(분)")
    ap.add_argument("--dry-run", action="store_true", help="수집 대상만 출력")
    ap.add_argument("--check", action="store_true", help="인증키 점검: 강남구 지난달 1회만 호출하고 저장하지 않음")
    args = ap.parse_args(argv)

    if args.check:
        return check()

    log = store.load_log()
    start = args.start or (min(k[1] for k in log) if log else "200601")
    todo = plan(log, start, args.end)
    print(f"수집 대상 {len(todo)}개 (구×월), 기간 {start}~{args.end}")
    if args.dry_run or not todo:
        return 0

    key = os.environ.get("DATA_GO_KR_SERVICE_KEY")
    if not key:
        print("환경변수 DATA_GO_KR_SERVICE_KEY 가 필요합니다.", file=sys.stderr)
        return 2
    kind = os.environ.get("DATA_GO_KR_APT_API", "detail")
    client = Client(key, kind=kind)
    print(f"API: {'상세' if kind == 'detail' else '기본'} 자료")
    try:
        done = run(client, todo, log, args.max_calls, max_minutes=args.max_minutes)
    except ApiError as e:
        print(f"오류: {e}", file=sys.stderr)
        return 1
    print(f"완료: {done}개 구·월 수집, API 호출 {client.calls}회")
    return 0


if __name__ == "__main__":
    sys.exit(main())
