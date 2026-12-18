import tempfile
import unittest
from pathlib import Path
from unittest import mock

from etl import api, build, collect, store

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
    return {"sgg_cd": g, "ym": ym, "day": day, "dong": "동", "jibun": "", "apt_name": "A",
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
            data = build.build(store.iter_all(base), log)
            gn = data["regions"]["11680"]
            self.assertEqual(data["years"], ["2024"])
            self.assertEqual(gn["yearly"][0]["n"], 5)  # 해제 거래 제외
            self.assertAlmostEqual(gn["yearly"][0]["ppy"], round(200000 / 84 * 3.3058, 1))
            self.assertIsNone(data["regions"]["11110"]["yearly"][0]["ppy"])  # 표본 부족
            self.assertEqual(data["meta"]["last_final_month"], "202401")
            self.assertEqual(data["meta"]["months_in_year"], {"2024": 1})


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


if __name__ == "__main__":
    unittest.main()
