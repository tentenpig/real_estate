"""사전 예측 채점: 기준 달·시점 정의와 '확정 달만 채점' 규칙을 확인."""
import math
import unittest

from etl import forecast


def fake_analysis():
    months = [f"{2020 + i // 12}{i % 12 + 1:02d}" for i in range(36)]
    # 월 +1% (log 0.01) 로 꾸준히 오르는 지수
    idx = [0.01 * i for i in range(36)]
    ks = [k for k in range(-12, 13) if k != -1]
    ev_its = {"id": "e1", "effective": "2021-01-10", "announced": "2021-01-10", "title": "t", "desc": "",
              "kind": "rate", "design": "its"}
    ev_did = {"id": "e2", "effective": "2021-01-10", "announced": "2021-01-10", "title": "t2", "desc": "",
              "kind": "tighten", "design": "did", "treated_label": "a", "control_label": "b",
              "did": {"k": ks, "beta": [0.002 * (k + 1) if k < -1 else -0.01 * (k + 1) for k in ks]}}
    return {"months": months, "seoul": {"index": idx, "volume": [100] * 36},
            "meta": {"last_final_month": "202106", "last_month": "202112"},
            "events": [ev_its, ev_did]}


class ForecastTest(unittest.TestCase):
    def test_seoul_actual_from_month_before(self):
        a = fake_analysis()
        v, st = forecast.seoul_actual(a, a["events"][0], 3)
        self.assertAlmostEqual(v, (math.exp(0.03) - 1) * 100, places=6)
        self.assertEqual(st, "final")
        _, st12 = forecast.seoul_actual(a, a["events"][0], 12)   # 202112 > 확정 202106
        self.assertEqual(st12, "provisional")

    def test_trend_baseline_continues_slope(self):
        a = fake_analysis()
        self.assertAlmostEqual(forecast.seoul_trend(a, a["events"][0], 6), (math.exp(0.06) - 1) * 100, places=4)
        # 시행 전 β 기울기 0.2%p/월 → 3개월 뒤 +0.6%p
        self.assertAlmostEqual(forecast.gap_trend(a["events"][1], 3), 0.6, places=4)

    def test_gap_actual_uses_beta_at_h_minus_1(self):
        a = fake_analysis()
        v, _ = forecast.gap_actual(a, a["events"][1], 6)
        self.assertAlmostEqual(v, -6.0, places=6)

    def test_context_has_no_post_event_data(self):
        a = fake_analysis()
        c = forecast.context(a, "e2")
        self.assertTrue(all(r["month"] <= "202012" for r in c["seoul_index_last_24m"]))
        self.assertTrue(all(int(k[1:]) <= -2 for k in c["pre_gap_pct"]))

    def test_score_only_final(self):
        rows = [
            {"status": "final", "actual": 5.0, "claude": 4.0, "trend": 0.0},
            {"status": "provisional", "actual": 5.0, "claude": -9.0, "trend": 0.0},
        ]
        s = forecast.score(rows)
        self.assertEqual(s["claude"]["n"], 1)
        self.assertEqual(s["claude"]["hit"], 1.0)
        self.assertEqual(s["trend"]["hit"], 0.0)       # 0 은 보합, 실제는 상승
        self.assertEqual(s["claude_closer"], 1)


if __name__ == "__main__":
    unittest.main()


class CalibrationTest(unittest.TestCase):
    def _row(self, eid, eff, tm, claude, trend, actual, status="final"):
        return {"id": eid, "effective": eff, "tm": tm, "target": "seoul", "h": 3,
                "claude": claude, "trend": trend, "actual": actual, "status": status, "avg": None, "calib": None}

    def test_no_data_means_half_half(self):
        coef, n = forecast.fit_blend([])
        self.assertEqual(n, 0)
        self.assertEqual(list(coef), [0.5, 0.5])

    def test_learns_from_past_only(self):
        # 과거: 실제 = 2 × Claude. 미래 이슈의 결과(엉뚱한 값)는 학습에 들어가면 안 된다.
        rows = [self._row(f"p{i}", f"2010-0{i + 1}-01", i, c, 0.0, 2 * c) for i, c in enumerate([1, 2, 3, 4, 5, 6])]
        target = self._row("now", "2012-01-01", 30, 3.0, 0.0, None, status="none")
        future = self._row("later", "2013-01-01", 31, 3.0, 0.0, -50.0)
        rows += [target, future]
        events = [{"id": r["id"], "effective": r["effective"], "base_m": 29 if r["id"] == "now" else r["tm"]} for r in rows]
        forecast.calibrate(rows, events)
        now = next(e for e in events if e["id"] == "now")
        self.assertEqual(now["calib"]["seoul"]["n"], 6)          # future 행은 제외
        self.assertGreater(now["calib"]["seoul"]["a"], 1.0)      # 반반보다 크게 키우는 쪽으로 배움
        self.assertEqual(target["avg"], 1.5)

    def test_outcome_known_only_after_target_month(self):
        # 앞선 이슈라도 목표 달이 기준 달보다 늦으면(아직 결과를 모름) 쓰지 않는다
        early = self._row("e", "2010-01-01", 40, 1.0, 1.0, 5.0)
        now = self._row("now", "2010-06-01", 41, 1.0, 1.0, None, status="none")
        events = [{"id": "e", "effective": "2010-01-01", "base_m": 0}, {"id": "now", "effective": "2010-06-01", "base_m": 30}]
        forecast.calibrate([early, now], events)
        self.assertEqual(events[1]["calib"]["seoul"]["n"], 0)
