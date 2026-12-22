"""홈 화면 앱(PWA): 매니페스트와 서비스 워커의 저장 목록이 실제 파일과 맞는지."""
import json
import re
import struct
import unittest
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"
PAGES = ["index.html", "analysis.html", "subscriptions.html"]


class PwaTest(unittest.TestCase):
    shell = re.findall(r'"([^"]+)"', re.search(r"const SHELL = \[(.*?)\];", (WEB / "sw.js").read_text("utf-8"), re.S)[1])

    def test_shell_files_exist(self):
        self.assertEqual([f for f in self.shell if not (WEB / f).is_file()], [])

    def test_pages_are_covered(self):
        for page in PAGES:
            html = (WEB / page).read_text("utf-8")
            self.assertIn('rel="manifest"', html)
            used = re.findall(r'<script src="([^"]+)"|<link rel="stylesheet" href="([^"]+)"', html)
            self.assertEqual({a or b for a, b in used} - set(self.shell), set(), page)

    def test_manifest(self):
        m = json.loads((WEB / "manifest.webmanifest").read_text("utf-8"))
        for icon in m["icons"]:
            w, h = struct.unpack(">II", (WEB / icon["src"]).read_bytes()[16:24])
            self.assertEqual(f"{w}x{h}", icon["sizes"])
        for url in [m["start_url"], *(s["url"] for s in m["shortcuts"])]:
            self.assertTrue((WEB / url).is_file(), url)


if __name__ == "__main__":
    unittest.main()
