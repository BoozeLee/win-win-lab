#!/usr/bin/env python3
"""Make the offline Android copy of the page: web/index.html -> android/app/src/main/assets/.

Run it after every change to web/index.html, then commit the result.
The app copy uses bundled fonts, has no web-app manifest or service worker,
and so needs no internet permission at all.
"""
import pathlib, re, shutil, sys

root = pathlib.Path(__file__).resolve().parent.parent
src = (root / "web" / "index.html").read_text(encoding="utf-8")
out_dir = root / "android" / "app" / "src" / "main" / "assets"
out_dir.mkdir(parents=True, exist_ok=True)

FONTS = """<style>
@font-face{font-family:Literata;font-weight:500;src:url(fonts/literata-latin-500-normal.woff2) format("woff2")}
@font-face{font-family:Literata;font-weight:600 700;src:url(fonts/literata-latin-600-normal.woff2) format("woff2")}
@font-face{font-family:Inter;font-weight:400;src:url(fonts/inter-latin-400-normal.woff2) format("woff2")}
@font-face{font-family:Inter;font-weight:500;src:url(fonts/inter-latin-500-normal.woff2) format("woff2")}
@font-face{font-family:Inter;font-weight:600;src:url(fonts/inter-latin-600-normal.woff2) format("woff2")}
</style>"""

def drop(pattern, text, flags=0, need=True):
    new, n = re.subn(pattern, "", text, flags=flags)
    if need and n == 0:
        sys.exit(f"build_android_assets: pattern not found: {pattern}")
    return new

s = src
s = drop(r'<link rel="manifest"[^>]*>\n', s)
s = drop(r'<meta name="theme-color"[^>]*>\n', s)
s = drop(r'<link rel="icon"[^>]*>\n', s)
s = drop(r'<link rel="apple-touch-icon"[^>]*>\n', s)
s = drop(r'<meta name="apple-mobile-web-app-[^>]*>\n', s)
s = drop(r'<link rel="preconnect"[^>]*>\n', s)
s, n = re.subn(r'<link href="https://fonts\.googleapis\.com[^>]*>', FONTS, s)
if n != 1:
    sys.exit("build_android_assets: Google Fonts link not found")
s = drop(r"<script>try\{if\('serviceWorker'.*?</script>\n", s, re.S)
if "googleapis" in s or "serviceWorker" in s:
    sys.exit("build_android_assets: online-only parts left in the page")

(out_dir / "index.html").write_text(s, encoding="utf-8")
fonts = root / "android" / "fonts-src"
(out_dir / "fonts").mkdir(exist_ok=True)
for f in fonts.glob("*.woff2"):
    shutil.copy(f, out_dir / "fonts" / f.name)
shutil.copy(fonts / "OFL.txt", out_dir / "fonts" / "OFL.txt")
print("wrote", out_dir / "index.html")
