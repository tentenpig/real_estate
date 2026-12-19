"""요인 분석: 합성 데이터에서 심어 둔 지수와 효과를 되찾는지 확인."""
import math
import random
import unittest

import numpy as np

from etl import analysis


def synth(effect=0.0, seed=1, start=(2015, 1), months=48, ev_month=24, treated_gu="11680"):
    """구 두 개(강남=영향, 노원=비교). 서울 공통 추세 월 +0.5%, 영향 집단은 시행 후 effect(log)만큼 더."""
    rnd = random.Random(seed)
    rows = []
    for gu in (treated_gu, "11350"):
        for c in range(40):
            level = rnd.uniform(6.5, 7.5)            # log(만원/㎡)
            for area in (59, 84):
                for _ in range(10):
                    m = rnd.randrange(months)
                    y = level + 0.005 * m + rnd.gauss(0, 0.02)
                    if gu == treated_gu and m >= ev_month:
                        y += effect
                    yr, mo = start[0] + (start[1] - 1 + m) // 12, (start[1] - 1 + m) % 12 + 1
                    rows.append({
                        "sgg_cd": gu, "ym": f"{yr}{mo:02d}", "day": "15", "dong": "가동", "jibun": str(c),
                        "apt_name": f"단지{c}", "area_m2": str(area), "price": str(round(math.exp(y) * area)),
                        "cancel": "0", "deal_kind": "", "apt_seq": f"{gu}-{c}",
                    })
    return rows


class IndexTest(unittest.TestCase):
    def test_recovers_common_trend(self):
        data = analysis.Data(synth())
        analysis.trim_outliers(data)
        b, _ = analysis.fit_index(data, np.ones(len(data), dtype=bool))
        o = analysis.month_index("201501")
        b = b[0][o:o + 48]
        slope = np.polyfit(np.arange(48), b - b[0], 1)[0]
        self.assertAlmostEqual(slope, 0.005, delta=0.0007)

    def test_mixture_does_not_move_index(self):
        # 비싼 집만 거래된 달이 있어도 지수는 흔들리지 않는다
        rows = synth()
        rows = [r for r in rows if not (r["ym"] == "201606" and r["sgg_cd"] == "11350")]
        data = analysis.Data(rows)
        b, _ = analysis.fit_index(data, np.ones(len(data), dtype=bool))
        b = b[0]
        m = analysis.month_index("201606")
        expected = (b[m - 1] + b[m + 1]) / 2
        self.assertAlmostEqual(b[m], expected, delta=0.02)


class EventStudyTest(unittest.TestCase):
    def _run(self, effect):
        data = analysis.Data(synth(effect=effect))
        tr = data.gu_mask(["11680"])
        ev_day = analysis.day_number("2017-01-01")
        return analysis.event_study(data, tr, ~tr, ev_day)

    def test_detects_planted_effect(self):
        res = self._run(-0.08)
        s = res["summary"]
        self.assertAlmostEqual(s["est"], -0.08, delta=0.02)
        self.assertLess(s["est"] + 1.96 * s["se"], 0)
        self.assertAlmostEqual(res["trend_adjusted"]["est"], -0.08, delta=0.03)

    def test_no_effect_is_not_significant(self):
        res = self._run(0.0)
        s = res["summary"]
        self.assertLess(abs(s["est"]), 2.5 * s["se"] + 0.01)

    def test_verdict(self):
        sig = {"est": -0.1, "se": 0.01}
        self.assertEqual(analysis.verdict({"summary": sig, "trend_adjusted": sig, "volume": {"relative": 0.5}},
                                          {"trend_adjusted": {"est": 0.0, "se": 0.01}}), {"price": "down", "volume": "down"})
        self.assertEqual(analysis.verdict({"summary": sig, "trend_adjusted": sig, "volume": {"relative": 1.0}},
                                          {"trend_adjusted": {"est": -0.09, "se": 0.01}})["price"], "trend")


class PriceTierTest(unittest.TestCase):
    def test_tier_uses_prices_before_the_window(self):
        data = analysis.Data(synth(months=48))
        b, _ = analysis.fit_index(data, np.ones(len(data), dtype=bool))
        o = analysis.month_index("201501")
        up = analysis.unit_price_at(data, b[0], o + 36)
        # 창 앞(시행 24~13개월 전)에 거래가 있는 집만 가격이 정해진다
        win = (data.m >= o + 12) & (data.m < o + 24)
        has = np.zeros(data.n_units, dtype=bool)
        has[data.unit[win]] = True
        self.assertTrue(np.array_equal(~np.isnan(up), has))


if __name__ == "__main__":
    unittest.main()
