import tempfile
import unittest
from pathlib import Path
from unittest import mock

from etl import api, build, collect, geocode, store

FIX = Path(__file__).parent / "fixtures"


class ParseTest(unittest.TestCase):
    def test_new_format(self):
        page = api.parse_page((FIX / "apt_trade_new.xml").read_text(), "11110", "202401")
        self.assertEqual(page.total, 2)
        a, b = page.rows
        self.assertEqual(a["price"], "95000")
        self.assertEqual(a["dong"], "내수동")
        self.assertEqual(a["cancel"], "0")
        self.assertEqual(b["cancel"], "1")
        self.assertEqual(b["deal_kind"], "직거래")

    def test_detail_format(self):
        (r,) = api.parse_page((FIX / "apt_trade_detail.xml").read_text(), "11680", "202503").rows
        self.assertEqual((r["apt_seq"], r["road_name"], r["rgst_date"], r["buyer"], r["seller"]),
                         ("11680-1234", "삼성로 212", "25.04.10", "개인", "개인"))
        self.assertEqual(geocode.complex_id("11680", "대치동", "316", "은마", r["apt_seq"]), "seq:11680-1234")

    def test_old_format(self):
        page = api.parse_page((FIX / "apt_trade_old.xml").read_text(), "11350", "200603")
        (r,) = page.rows
        self.assertEqual((r["price"], r["dong"], r["area_m2"], r["day"]), ("41000", "상계동", "59.39", "15"))

    def test_errors(self):
        with self.assertRaises(api.QuotaExceeded):
            api.parse_page((FIX / "error_quota.xml").read_text(), "11110", "202401")
        with self.assertRaises(api.ApiError):
            api.parse_page((FIX / "error_key.xml").read_text(), "11110", "202401")


class FinalityTest(unittest.TestCase):
    def test_is_final(self):
        self.assertFalse(store.is_final("202401", None))
        self.assertFalse(store.is_final("202401", "2024-04-30"))
        self.assertTrue(store.is_final("202401", "2024-05-01"))
        self.assertTrue(store.is_final("200601", "2026-12-18"))

    def test_plan_skips_final_and_orders_newest_first(self):
        log = {("11110", "202401"): {"fetched_at": "2026-01-01"},
               ("11110", "202611"): {"fetched_at": "2026-12-01"}}
        todo = collect.plan(log, "202401", "202402", gus={"11110": "종로구", "11140": "중구"})
        self.assertEqual(todo, [("11140", "202402"), ("11110", "202402"), ("11140", "202401")])
        self.assertIn(("11110", "202611"), collect.plan(log, "202611", "202611", gus={"11110": ""}))

    def test_month_range(self):
        self.assertEqual(store.month_range("202411", "202502"), ["202411", "202412", "202501", "202502"])


def row(g, ym, price, area="84", cancel="0", day="1"):
    return {"sgg_cd": g, "ym": ym, "day": day, "dong": "동", "jibun": "1", "apt_name": "A",
            "area_m2": area, "floor": "1", "build_year": "2000", "price": str(price),
            "deal_kind": "", "cancel": cancel}


class StoreAndBuildTest(unittest.TestCase):
    def test_replace_and_build(self):
        with tempfile.TemporaryDirectory() as d:
            base = Path(d)
            store.replace_months({("11680", "202401"): [row("11680", "202401", 100000 + i) for i in range(6)],
                                  ("11110", "202401"): [row("11110", "202401", 50000)]}, base)
            # 같은 (구, 월)을 다시 수집하면 교체된다.
            store.replace_months({("11680", "202401"): [row("11680", "202401", 200000, day=str(i + 1)) for i in range(5)]
                                  + [row("11680", "202401", 1, cancel="1")]}, base)
            rows = list(store.read_year("2024", base))
            self.assertEqual(sum(r["sgg_cd"] == "11680" for r in rows), 6)
            # gzip 결과가 결정적이어야 한다
            before = store.year_file("2024", base).read_bytes()
            store.replace_months({("11110", "202401"): [row("11110", "202401", 50000)]}, base)
            self.assertEqual(before, store.year_file("2024", base).read_bytes())

            log = {(g, "202401"): {"fetched_at": "2024-06-01"} for g in build.SEOUL_GU}
            geo = {"11680|동|1": {"lat": "37.5", "lng": "127.05"}}
            data, cx = build.build(store.iter_all(base), log, geo)
            gn = data["regions"]["11680"]
            self.assertEqual(data["years"], ["2024"])
            self.assertEqual(gn["yearly"][0]["n"], 5)  # 해제 거래 제외
            self.assertAlmostEqual(gn["yearly"][0]["ppy"], round(200000 / 84 * 3.3058, 1))
            self.assertIsNone(data["regions"]["11110"]["yearly"][0]["ppy"])  # 표본 부족
            self.assertEqual(data["meta"]["last_final_month"], "202401")
            self.assertEqual(data["meta"]["months_in_year"], {"2024": 1})
            # 단지·법정동
            self.assertEqual(data["meta"]["complexes"], 2)
            (item,) = cx["items"]  # 좌표가 있는 강남 단지만
            self.assertEqual((item["id"], item["n"], item["lat"]), ("11680|동|1", [5], 37.5))
            self.assertEqual(len(item["recent"]), 5)
            self.assertEqual(item["recent"][0][0], "20240105")  # 최신 거래부터
            self.assertEqual(data["dongs"]["11680|동"]["lat"], 37.5)
            self.assertEqual(data["dongs"]["11110|동"]["ppy"], [None])  # 1건 < 최소 3건
            self.assertIsNone(data["dongs"]["11110|동"]["lat"])


class GeocodeTest(unittest.TestCase):
    def test_complex_id(self):
        self.assertEqual(geocode.complex_id("11110", " 내수동", "72 ", "X"), "11110|내수동|72")
        self.assertEqual(geocode.complex_id("11110", "내수동", "", "경희궁"), "11110|내수동|#경희궁")

    def test_locate_prefers_address_then_keyword(self):
        k = geocode.Kakao("dummy")
        c = {"sgg_cd": "11110", "dong": "내수동", "jibun": "72", "apt_name": "경희궁의아침"}
        with mock.patch.object(k, "_get", side_effect=[[{"y": "37.57", "x": "126.97"}]]) as g:
            self.assertEqual(k.locate(c), ("37.57", "126.97", "address"))
            self.assertIn("서울특별시 종로구 내수동 72", g.call_args[0][1])
        other_gu = {"y": "1", "x": "2", "address_name": "서울 중구 …", "category_name": "부동산 > 주거시설 > 아파트"}
        good = {"y": "37.5", "x": "126.9", "address_name": "서울 종로구 내수동", "category_name": "부동산 > 주거시설 > 아파트"}
        with mock.patch.object(k, "_get", side_effect=[[], [other_gu, good]]):
            self.assertEqual(k.locate(c), ("37.5", "126.9", "keyword"))
        with mock.patch.object(k, "_get", side_effect=[[], [other_gu]]):
            self.assertIsNone(k.locate(c))


class RunTest(unittest.TestCase):
    def test_quota_stops_and_keeps_progress(self):
        class Fake:
            calls = 0

            def fetch_month(self, g, ym):
                self.calls += 1
                if self.calls > 2:
                    raise api.QuotaExceeded("한도")
                return [row(g, ym, 10000)]

        log = {}
        with mock.patch.object(store, "replace_months") as rep, mock.patch.object(store, "save_log"):
            n = collect.run(Fake(), [("11110", "202402"), ("11110", "202401"), ("11140", "202401")], log, 100)
        self.assertEqual(n, 2)
        self.assertEqual(set(log), {("11110", "202402"), ("11110", "202401")})
        rep.assert_called_once()


class DeadlineTest(unittest.TestCase):
    def test_stops_at_time_budget(self):
        class Ok:
            calls = 0

            def fetch_month(self, g, ym):
                self.calls += 1
                return [row(g, ym, 10000)]

        log = {}
        with mock.patch.object(store, "replace_months"), mock.patch.object(store, "save_log"), \
                mock.patch.object(collect.time, "monotonic", side_effect=[0, 0, 0, 10_000]):
            n = collect.run(Ok(), [("11110", "202403"), ("11110", "202402"), ("11110", "202401")], log, 100, max_minutes=1)
        self.assertEqual(n, 2)


class SkipTest(unittest.TestCase):
    def test_network_error_skips_month(self):
        class Flaky:
            calls = 0

            def fetch_month(self, g, ym):
                self.calls += 1
                if ym == "202401":
                    raise api.NetworkError("timed out")
                return [row(g, ym, 10000)]

        log = {}
        with mock.patch.object(store, "replace_months"), mock.patch.object(store, "save_log"):
            n = collect.run(Flaky(), [("11110", "202402"), ("11110", "202401"), ("11140", "202402")], log, 100)
        self.assertEqual(n, 2)
        self.assertNotIn(("11110", "202401"), log)  # 다음 실행에서 다시 수집 대상

    def test_many_consecutive_failures_stop(self):
        class Down:
            calls = 0

            def fetch_month(self, g, ym):
                self.calls += 1
                raise api.NetworkError("timed out")

        todo = [("11110", f"2024{m:02d}") for m in range(1, 13)] * 3
        with mock.patch.object(store, "replace_months"), mock.patch.object(store, "save_log"):
            d = Down()
            collect.run(d, todo, {}, 1000)
        self.assertEqual(d.calls, collect.MAX_CONSECUTIVE_FAILS)


if __name__ == "__main__":
    unittest.main()
