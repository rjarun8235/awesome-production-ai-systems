"""Request every external link once and report the ones that are gone.

Only 404, 410 and DNS failures count as broken. Many sites answer bots with 403 or 429, which says
nothing about the page. Run with --titles to print the page title next to each URL.
"""

from __future__ import annotations

import html
import re
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from check_docs import HTML_LINK, MD_LINK, ROOT, markdown_files, strip_fences

SELF = "rjarun8235"  # this repo's own URLs do not exist until it is public
AGENT = "Mozilla/5.0 (compatible; link-check; +https://github.com/rjarun8235)"


def collect() -> dict[str, set[str]]:
    urls: dict[str, set[str]] = {}
    for path in markdown_files():
        body = re.sub(r"`[^`]*`", "", strip_fences(path.read_text(encoding="utf-8")))
        for url in MD_LINK.findall(body) + HTML_LINK.findall(body):
            if url.startswith("http") and SELF not in url:
                urls.setdefault(url, set()).add(path.relative_to(ROOT).as_posix())
    return urls


def fetch(url: str) -> tuple[str, str, str]:
    headers = {"User-Agent": AGENT, "Accept": "*/*"}
    request = urllib.request.Request(url, headers=headers)  # noqa: S310
    try:
        with urllib.request.urlopen(request, timeout=20) as response:  # noqa: S310
            head = response.read(200_000).decode("utf-8", "replace")
            match = re.search(r"<title[^>]*>(.*?)</title>", head, re.DOTALL | re.IGNORECASE)
            title = html.unescape(" ".join(match.group(1).split())) if match else ""
            return url, "ok", title
    except urllib.error.HTTPError as exc:
        return url, "broken" if exc.code in (404, 410) else "unknown", f"HTTP {exc.code}"
    except urllib.error.URLError as exc:
        gone = "Name or service not known" in str(exc.reason)
        return url, "broken" if gone else "unknown", str(exc.reason)
    except (TimeoutError, OSError, ValueError) as exc:
        return url, "unknown", str(exc)


def main() -> int:
    urls = collect()
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(fetch, sorted(urls)))
    for url, status, detail in results:
        if status != "ok" or "--titles" in sys.argv:
            print(f"{status:8} {url}\n         {detail}  <- {', '.join(sorted(urls[url]))}")
    broken = sum(1 for r in results if r[1] == "broken")
    unknown = sum(1 for r in results if r[1] == "unknown")
    print(
        f"{len(results)} links: {len(results) - broken - unknown} ok, {unknown} unverified, {broken} broken"
    )
    return 1 if broken else 0


if __name__ == "__main__":
    sys.exit(main())
