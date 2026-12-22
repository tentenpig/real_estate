"""청약 공고: data/subscriptions.json 형식 검사 + 날짜·정렬 로직(node)."""
import datetime
import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"
KINDS = {"subscription", "rental", "public", "etc"}
TEXT = {"region", "summary", "memo", "address", "mapQuery", "priceRange"}
KEYS = TEXT | {"id", "kind", "title", "dates", "links", "noticeDate", "noticeUrl", "units", "facts", "updated"}


def is_date(s):
    try:
        return isinstance(s, str) and len(s) == 10 and bool(datetime.date.fromisoformat(s))
    except ValueError:
        return False


def is_url(s):
    return isinstance(s, str) and s.startswith("https://")


def is_text(s):
    return isinstance(s, str) and bool(s)


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def rows(it, key, ok):
    return isinstance(it.get(key, []), list) and all(isinstance(r, dict) and ok(r) for r in it.get(key, []))


def validate(items):
    errs, seen = [], set()
    for it in items:
        def check(ok, msg):
            if not ok:
                errs.append(f"{it.get('id')}: {msg}")
        check(re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", str(it.get("id"))), "id는 영문 소문자·숫자·하이픈")
        check(it.get("id") not in seen, "id 중복")
        seen.add(it.get("id"))
        check(it.get("kind") in KINDS, "kind")
        check(is_text(it.get("title")), "title")
        for k in TEXT & it.keys():
            check(is_text(it[k]), k)
        for k in {"noticeDate", "updated"} & it.keys():
            check(is_date(it[k]), f"{k}는 YYYY-MM-DD")
        check("noticeUrl" not in it or is_url(it["noticeUrl"]), "noticeUrl은 https://")
        check("dates" in it and rows(it, "dates", lambda r: is_text(r.get("label")) and is_date(r.get("date"))), "dates는 [{label, date}]")
        check("links" in it and rows(it, "links", lambda r: is_text(r.get("label")) and is_url(r.get("url"))), "links는 [{label, url}]")
        check(rows(it, "facts", lambda r: is_text(r.get("label")) and isinstance(r.get("value"), str)), "facts는 [{label, value}]")
        check(rows(it, "units", lambda r: is_text(r.get("type")) and is_num(r.get("area", 0)) and isinstance(r.get("count", 0), int)
                   and isinstance(r.get("price", ""), str)), "units는 [{type, area?, count?, price?}]")
        check(not it.keys() - KEYS, f"알 수 없는 항목 {sorted(it.keys() - KEYS)}")
    return errs


class DataTest(unittest.TestCase):
    def test_file(self):
        self.assertEqual(validate(json.loads((WEB / "data/subscriptions.json").read_text("utf-8"))), [])

    def test_validator_catches_errors(self):
        ok = {"id": "a", "kind": "rental", "title": "A", "dates": [], "links": []}
        self.assertEqual(validate([ok]), [])
        for bad in ({"id": "A B"}, {"kind": "x"}, {"dates": [{"label": "l", "date": "2026-13-01"}]},
                    {"links": [{"label": "l", "url": "http://x"}]}, {"noticeDate": "12/3"}, {"units": [{"type": ""}]}, {"status": "x"}):
            self.assertEqual(len(validate([{**ok, **bad}])), 1, bad)
        self.assertEqual(len(validate([ok, ok])), 1)


@unittest.skipUnless(shutil.which("node"), "node 없음")
class CoreTest(unittest.TestCase):
    def run_js(self, expr):
        js = """const C = require(process.argv[1]);
        const item = (id, dates, o = {}) => ({ id, title: id, dates: dates.map((date, i) => ({ label: "일정" + i, date })), ...o });
        console.log(JSON.stringify(%s));""" % expr
        out = subprocess.run(["node", "-e", js, str(WEB / "subscriptions-core.js")], capture_output=True, text=True, check=True)
        return json.loads(out.stdout)

    def test_upcoming(self):
        got = self.run_js("""C.upcoming([item("late", ["2026-12-01", "2026-12-20"]), item("soon", ["2026-12-05"]), item("nodate", []),
            item("old", ["2026-11-01"]), item("notice", [], { noticeDate: "2026-12-06" }), item("today", ["2026-12-04"])], "2026-12-04")
            .map((x) => [x.item.id, x.next && x.next.date])""")
        self.assertEqual(got, [["today", "2026-12-04"], ["soon", "2026-12-05"], ["notice", "2026-12-06"], ["late", "2026-12-20"], ["nodate", None]])

    def test_scrapped(self):
        got = self.run_js("""C.scrapped([item("old1", ["2026-01-01"]), item("old2", ["2026-01-01"]), item("next", ["2027-01-01"]), item("no", [])],
            "2026-12-04", { old1: 1, old2: 2, next: 0 }).map((x) => x.item.id)""")
        self.assertEqual(got, ["next", "old2", "old1"])

    def test_calendar(self):
        got = self.run_js("""[...C.eventsByDay([item("a", ["2026-11-01", "2026-12-10", "2026-12-10"], { noticeDate: "2026-11-01" }),
            item("b", ["2026-12-10"])])].map(([d, r]) => [d, r.map((x) => [x.item.id, x.labels.length])])""")
        self.assertEqual(got, [["2026-11-01", [["a", 2]]], ["2026-12-10", [["a", 2], ["b", 1]]]])

    def test_dates(self):
        got = self.run_js("""[C.dDay("2026-12-04", "2026-12-04"), C.dDay("2027-01-01", "2026-12-30"), C.dDay("2026-12-01", "2026-12-04"),
            C.shiftMonth("2026-12", 1), C.shiftMonth("2026-01", -1), C.daysInMonth("2028-02"), C.formatDay("2026-12-22")]""")
        self.assertEqual(got, ["D-day", "D-2", "D+3", "2027-01", "2025-12", 29, "12월 22일 (화)"])
