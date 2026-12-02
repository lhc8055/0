#!/usr/bin/env python3
"""第二轮：抓取单人训练地图资源（manifest/world/gameplay/scene.glb + 贴图）。"""
import os, json, gzip, urllib.request, concurrent.futures

BASE = "https://www.bilibilitoy.com/toy/golden-hour/54263300497408-v72560/"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "site")
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
HDRS = {"User-Agent": UA, "Referer": "https://www.bilibili.com/", "Accept": "*/*"}

def get(url):
    req = urllib.request.Request(url, headers=HDRS)
    with urllib.request.urlopen(req, timeout=180) as r:
        d = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            d = gzip.decompress(d)
        return d

def save(url, data):
    rel = url[len(BASE):].split("?")[0]
    p = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "wb") as f:
        f.write(data)
    print("GET %9d %s" % (len(data), rel), flush=True)
    return p

cat = json.load(open(os.path.join(OUT, "assets/maps/catalog.json")))
jobs = []
for m in cat["maps"]:
    d = "assets/maps/%s/%s/" % (m["id"], m["version"])
    for f in ("manifest.json", "world.json", "gameplay.json"):
        jobs.append(BASE + d + f)

def one(u):
    try:
        save(u, get(u))
        return u, None
    except Exception as e:
        return u, str(e)

with concurrent.futures.ThreadPoolExecutor(8) as ex:
    for u, err in ex.map(one, jobs):
        if err:
            print("FAIL", u, err)

# 解析 manifest 找 GLB / 贴图
glbs = []
for m in cat["maps"]:
    p = os.path.join(OUT, "assets/maps/%s/%s/manifest.json" % (m["id"], m["version"]))
    if not os.path.exists(p):
        continue
    man = json.load(open(p))
    print(json.dumps(man, ensure_ascii=False)[:600])
    if man.get("sceneAsset"):
        glbs.append(BASE + man["sceneAsset"])
    for k in ("textures", "assets"):
        for a in (man.get(k) or []):
            glbs.append(BASE + (a if isinstance(a, str) else a.get("path", "")))

with concurrent.futures.ThreadPoolExecutor(4) as ex:
    for u, err in ex.map(lambda u: one(u), glbs):
        if err:
            print("FAIL", u, err)
print("done")
