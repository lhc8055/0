#!/usr/bin/env python3
"""递归镜像 bilibilitoy 上的 golden-hour 游戏目录。"""
import os, re, sys, json, hashlib, urllib.parse, urllib.request, concurrent.futures, time

BASE = "https://www.bilibilitoy.com/toy/golden-hour/54263300497408-v72560/"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "site")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
HDRS = {"User-Agent": UA, "Referer": "https://www.bilibili.com/",
        "Accept": "*/*"}

seen = set()
fail = []
total = [0]

def fetch(url):
    req = urllib.request.Request(url, headers=HDRS)
    with urllib.request.urlopen(req, timeout=60) as r:
        data = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            import gzip; data = gzip.decompress(data)
        return data, r.headers.get("Content-Type", "")

def local_path(url):
    p = url[len(BASE):] if url.startswith(BASE) else urllib.parse.urlparse(url).path
    p = p.split("?")[0].split("#")[0]
    if not p or p.endswith("/"):
        p += "index.html"
    return os.path.join(OUT, p)

JS_REF = [
    re.compile(r"""import\s*(?:[^'"(]*?\bfrom\s*)?['"]([^'"]+)['"]"""),
    re.compile(r"""import\s*\(\s*['"]([^'"]+)['"]\s*\)"""),
    re.compile(r"""new\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)"""),
    re.compile(r"""fetch\s*\(\s*['"]([^'"]+)['"]"""),
    re.compile(r"""['"]((?:\./|\.\./|/toy/)[\w./\-@%]+\.(?:js|mjs|css|json|png|jpg|jpeg|webp|svg|glb|gltf|bin|ktx2|mp3|ogg|wav|woff2?|ttf|wasm|hdr|exr|obj|fbx|txt))['"]"""),
]
CSS_REF = [re.compile(r"""url\(\s*['"]?([^'")]+)['"]?\s*\)"""),
           re.compile(r"""@import\s+['"]([^'"]+)['"]""")]
HTML_REF = [re.compile(r"""(?:src|href)\s*=\s*['"]([^'"]+)['"]""")]

def refs_of(text, kind):
    out = []
    pats = {"js": JS_REF, "css": CSS_REF, "html": HTML_REF}.get(kind, JS_REF)
    for p in pats:
        for m in p.findall(text):
            out.append(m)
    return out

def norm(ref, base_url):
    if ref.startswith(("data:", "blob:", "#", "mailto:", "javascript:", "http://", "https://")):
        if ref.startswith("https://www.bilibilitoy.com"):
            return ref
        return None
    return urllib.parse.urljoin(base_url, ref)

def crawl(url, depth=0):
    if url in seen:
        return
    seen.add(url)
    lp = local_path(url)
    if os.path.exists(lp) and os.path.getsize(lp) > 0:
        with open(lp, "rb") as f:
            data = f.read()
        ct = ""
    else:
        try:
            data, ct = fetch(url)
        except Exception as e:
            fail.append((url, str(e)))
            print("FAIL", url, e, flush=True)
            return
        os.makedirs(os.path.dirname(lp), exist_ok=True)
        with open(lp, "wb") as f:
            f.write(data)
        total[0] += len(data)
        print("GET %8d %s" % (len(data), url[len(BASE):] if url.startswith(BASE) else url), flush=True)

    ext = os.path.splitext(url)[1].lower()
    kind = None
    if ext in (".js", ".mjs"):
        kind = "js"
    elif ext == ".css":
        kind = "css"
    elif ext in (".html", ".htm"):
        kind = "html"
    if not kind:
        return
    try:
        text = data.decode("utf-8", "ignore")
    except Exception:
        return
    kids = []
    for r in refs_of(text, kind):
        u = norm(r, url)
        if u and u.startswith(BASE):
            kids.append(u)
    # 并发子节点
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as ex:
        list(ex.map(lambda u: crawl(u, depth + 1), kids))

if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    start = sys.argv[1] if len(sys.argv) > 1 else BASE + "index.html"
    crawl(start)
    print("\n=== done: %d urls, %.2f MB, %d fail ===" % (len(seen), total[0] / 1048576, len(fail)))
    with open(os.path.join(os.path.dirname(OUT), "crawl-report.json"), "w") as f:
        json.dump({"urls": sorted(seen), "fail": fail, "bytes": total[0]}, f, indent=1)
