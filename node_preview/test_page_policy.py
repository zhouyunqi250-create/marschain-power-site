"""Production page policy tests using the actual desktop and mobile generators."""
import base64
import hashlib
import os
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from node_preview.cloud_publish import apply_page_policy
from node_preview.frontend import build_preview
from node_preview.test_frontend import fixture


def digest(data):
    return "sha256-" + base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


class PagePolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pages = {}
        for analytics in (True, False):
            settings = {"BAIDU_TONGJI_SITE_ID": "5148bd28eb8aa709f3232af1c8764500" if analytics else "",
                        "MICROSOFT_CLARITY_PROJECT_ID": "", "CLARITY_PROJECT_ID": ""}
            with tempfile.TemporaryDirectory() as temp, patch.dict(os.environ, settings):
                root = Path(temp)
                build_preview(fixture(), root, production=True)
                cls.runtime = (root / "live_preview.js").read_bytes()
                path = "/assets/node-" + hashlib.sha256(cls.runtime).hexdigest() + "/live_preview.js"
                for mobile, name in enumerate(("index.html", "m/index.html")):
                    cls.pages[mobile, analytics] = (root / name).read_text(encoding="utf-8").replace(
                        'src="/live_preview.js"', f'src="{path}"')

    def test_final_scripts_and_downloads(self):
        for (mobile, analytics), html in self.pages.items():
            with self.subTest(mobile=mobile, analytics=analytics):
                final = apply_page_policy(html, mobile=mobile)
                meta = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)">', final)
                self.assertLess(final.index('<meta charset="utf-8">'), meta.start())
                self.assertLess(meta.end(), final.index("<script"))
                self.assertIn('integrity="' + digest(self.runtime) + '"', final)
                self.assertEqual("hm.baidu.com" in meta[1], analytics)
                self.assertIn("img-src 'self' data: blob:", meta[1])
                self.assertNotIn("frame-ancestors", meta[1])
                scripts = re.search(r"script-src ([^;]+)", meta[1])[1]
                self.assertNotIn("unsafe-", scripts)
                self.assertEqual(re.findall(r"'(sha256-[^']+)'", scripts),
                                 [digest(js.encode()) for js in re.findall(r"<script>(.*?)</script>", html, re.S)])
                with self.assertRaises(ValueError):
                    apply_page_policy(final, mobile=mobile)

    def test_prefixed_redirect_hash_uses_final_bytes(self):
        html = self.pages[False, False].replace('src="/assets/', 'src="/rank/assets/')
        for path in ("/m/", "/m/index.html", "/index.html", "/"):
            html = html.replace('"' + path + '"', '"/rank' + path + '"')
        final = apply_page_policy(html, prefix="rank")
        self.assertIn(digest(re.search(r"<script>(.*?)</script>", html, re.S)[1].encode()), final)

    def test_unreviewed_scripts_fail_before_upload(self):
        page = self.pages[False, True]
        for altered in (
            page.replace("<script>", "<script>/*changed*/", 1),
            page.replace("</head>", "<script></script></head>"),
            page.replace("</head>", "<ScRipt></ScRipt></head>"),
            page.replace('type="application/json"', 'type="text/javascript"', 1),
            page.replace('src="/assets/', 'src="https://example.org/assets/'),
            page.replace("const io =", "const changed =", 1),
        ):
            with self.assertRaises(ValueError):
                apply_page_policy(altered)


if __name__ == "__main__":
    unittest.main()
