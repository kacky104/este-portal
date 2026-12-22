#!/usr/bin/env bash
set -euo pipefail

# ── 他媒体への中継役（第38便・論点② C-2「引き取り型」）─────────────────────
#
# ★★★ このファイルは「リポジトリが正本、VPSがコピー」。import.sh と同じ作法。
#   配置（Windowsのリポジトリから）:
#     scp scripts/relay.sh root@160.251.174.184:/root/relay.sh
#     ssh root@160.251.174.184 "chmod +x /root/relay.sh"
#
# ★★★ このスクリプトは【中身を理解しない】。
#   フクエスから「このリクエストを投げて」というジョブを引き取り、宛先を検査して投げ、
#   結果をそのまま返すだけ。ログイン処理も照合処理も持たない。
#   → だからここは滅多に変更されない。第36便の「VPS上にしか無く版管理されないコード」
#     問題が構造的に起きない。**この性質を壊す変更をしないこと。**
#   ★ 何かをここに書きたくなったら、それはフクエス側に書くべきもの。
#
# 使い方:
#   /root/relay.sh          … 既定50秒ぶん回して終わる
#   /root/relay.sh 20       … 20秒ぶん
#
# crontab:
#   * * * * * set -a; . /root/import.env; /usr/bin/bash /root/relay.sh >> /root/relay.log 2>&1
#   ★ 毎分起動し、1回の起動の中でポーリングする。
#     出勤の更新は login→read→write→再read の4往復。1分に1件しか引かない形だと
#     1サイクル4分かかる。起動の中で回すことで1分弱に収まる。
#   ★ flock があるので、前の周が長引いても二重に走らない。
#
# ★★ ログは【仕事をしたときと、異常のときだけ】書く。
#   毎分「0 件」を書くと 1日約1,440行 育つうえに、本当に見たい行が埋もれる。
#   「動いているか」は /root/relay.heartbeat の更新時刻で分かる（毎周かならず上書き＝育たない）:
#     ls -l --time-style=full-iso /root/relay.heartbeat
#   ★ 育つログではなく、育たない1ファイルで生存を示す。

SPAN="${1:-50}"
BASE="https://fukues.com"
SECRET="${CRON_SECRET:?set CRON_SECRET}"

# ★ サーキットブレーカー（禁則273）。import.sh と同じファイルを共有する。
#   駅ちかが「重い」と言ってきたら、取り込みも中継もまとめて引く。
#
# ★★★★★★ 【第254便】止めた【理由】は、止めを書いた側のログにしかない。
#   ★ 2026-09-10 夜に踏んだ: ジョブが queued・attempts 0 のまま動かず、crontab は「1分ごと」。
#     ★ relay.log には「backoff 中 -> skip」だけ。★ いつまでか も なぜか も書いていない。
#     ★ 実際に止めたのは **import.sh**（駅ちかの公開ページが 502）。★ 理由は /root/import.log にあった。
#     ★★ しかも両者は同じことを別の言葉で書く（relay.sh は「駅ちかが」、import.sh は「<URL> が」）。
#        → ★ 片方の言葉で grep すると空振りして「理由がどこにも無い」という誤った結論になる。
#   → ★★★ ここに【解除時刻】【残り分数】【理由の在処】を書く。★ 次の人に探させない。
#
# ★★ 期限が切れていたら import.sh と同じく消して「解除」を書く。
#   ★ これまで relay.sh は消さなかったので、**relay.log に「解除」が一度も出なかった**。
#   ★ 期限そのものは変えていない（★ 期限前に消すことはしない）。★ 止めの強さは同じ。
BACKOFF_FILE=/root/import.backoff
if [ -f "$BACKOFF_FILE" ]; then
  UNTIL_TS="$(cat "$BACKOFF_FILE" 2>/dev/null || echo 0)"
  case "$UNTIL_TS" in ""|*[!0-9]*) UNTIL_TS=0 ;; esac
  NOW_TS="$(date +%s)"
  if [ "$NOW_TS" -lt "$UNTIL_TS" ]; then
    UNTIL_JST="$(TZ=Asia/Tokyo date -d "@$UNTIL_TS" '+%F %T' 2>/dev/null || echo "$UNTIL_TS")"
    LEFT_MIN="$(( (UNTIL_TS - NOW_TS + 59) / 60 ))"
    echo "=== $(TZ=Asia/Tokyo date '+%F %T') relay: [BACKOFF] 中（${UNTIL_JST} まで・あと約${LEFT_MIN}分）-> skip ★ 止めた理由は grep -h BACKOFF /root/import.log /root/relay.log ★ 今すぐ解除するなら rm ${BACKOFF_FILE} ==="
    exit 0
  fi
  rm -f "$BACKOFF_FILE"
  echo "=== $(TZ=Asia/Tokyo date '+%F %T') relay: [BACKOFF] 解除 ==="
fi

exec 9>/root/relay.lock
flock -n 9 || { echo "relay: already running -> skip"; exit 0; }

python3 - "$BASE" "$SECRET" "$SPAN" "$BACKOFF_FILE" <<'PY'
import sys, json, time, base64, gzip, subprocess, os
from urllib.parse import urlparse

BASE, SECRET, SPAN, BACKOFF_FILE = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]

# ★★★ VPS 側の allowlist。フクエス側にも同じ表がある（src/lib/relayJob.ts）。
#   片方だけに頼らない。フクエス側が壊れても、ここで止まる。
# ★ 2026-08-31（第80便）で eslove.jp を追加。★ フクエス側（src/lib/relayJob.ts）と同じ組にすること
# ★ 2026-09-02（第109便）で estama.jp（エステ魂）を追加。
# ★ 2026-11-07（第1769便）で www.esthe-ranking.jp（全国エステランキング）を追加。
# ★ 2026-11-10（第1903便）で qzin.jp（バニラ）を追加。
ALLOWED_HOSTS = {"ranking-deli.jp", "eslove.jp", "estama.jp", "www.esthe-ranking.jp", "qzin.jp", "cocoa-job.jp", "www.fuzoku-job109.com", "relaxation-spa-aillis.com", "h-weather.com"}  # 第2173便: 公式HP すぐるくん（アイリス様）／ 第1917便: ココアの動画の記事／第2073便: はじめての風俗アルバイト
# ★★ 第2173便: 公式HP（すぐるくん）はお店ごとにドメインが違う。対応するお店のドメインを1つずつ足す。
#   ★ この宛先へ投げてよいのは /admin/ で始まる場所だけ。フクエス側（src/lib/suguruHosts.ts の SUGURU_HOSTS）と同じ組にすること。
ADMIN_ONLY_HOSTS = {"relaxation-spa-aillis.com", "h-weather.com"}   # 第2181便: ジラフ様
ADMIN_ONLY_PATH = "/admin/"
# ★★★ 第106便: ファイル付き POST のとき、画像を【取りに行ってよい先】。★ 宛先の表とは別（混ぜない）。
#   ★ フクエス側（src/lib/relayMultipart.ts RELAY_FILE_HOSTS）と同じ組にすること。relayhosts の点検で突き合わせる。
#   ★ 取りに行く口も1つに限る（/api/relay/file）。任意のURLを取りに行く道具にしない。
FILE_HOSTS = {"fukues.com"}
FILE_PATH = "/api/relay/file"
FILE_MAX_BYTES = 10 * 1024 * 1024   # 駅ちかの画面の注記「10MB 以下」
FILE_TMP = "/tmp/relay.f"
MAX_TIME = 30          # 1リクエストの上限（秒）
# ★★★ 第1840便: 駅ちかの動画投稿。動画は Supabase の【署名付き URL】から直接取る（Vercel を通すと大きいファイルを返せない）
#   ★ 取りに行ってよいのは、このプロジェクトの conecf-videos バケットの署名付き URL だけ（フクエス側 relayMultipart.ts と同じ組）
#   ★ 動画は VPS の手元に置いて使い回す（同じ置き場の動画は2回目から取りに行かない）。7日使わなければ消す
VIDEO_HOST = "efjrpanojfahqjwqpagg.supabase.co"
VIDEO_PATH_PREFIX = "/storage/v1/object/sign/conecf-videos/"
VIDEO_MAX_BYTES = 256 * 1024 * 1024  # 駅ちかの上限「最大256MB」
VIDEO_TYPES = {"video/mp4", "video/quicktime"}
VIDEO_CACHE = "/root/relay-video-cache"
VIDEO_CACHE_DAYS = 7
MAX_TIME_VIDEO = 300   # 動画を送る1リクエストの上限（秒）
BACKOFF_HOST = "ranking-deli.jp"   # ★ 第2092便: relay 全体を止めるのは、このホストの 429／5xx だけ
BACKOFF_SEC = 1800     # 429（多すぎる）を見たら30分引く
BACKOFF_SEC_5XX = 600  # 5xx（駅ちか側の不調）は10分（第636便・import.sh と揃えた）
IDLE_SLEEP = 5         # ジョブが無いときの待ち

HDR = "/tmp/relay.h"
BDY = "/tmp/relay.b"
HEARTBEAT = "/root/relay.heartbeat"

def log(msg):
    print("%s relay: %s" % (time.strftime("%F %T"), msg), flush=True)

def call(path, payload):
    r = subprocess.run(
        ["curl", "-s", "--max-time", "60", "-X", "POST", path,
         "-H", "Authorization: Bearer " + SECRET,
         "-H", "Content-Type: application/json",
         "--data-binary", "@-"],
        input=json.dumps(payload), capture_output=True, text=True)
    try:
        return json.loads(r.stdout or "{}")
    except Exception:
        return {"ok": False, "error": "フクエスの応答をJSONとして読めない: " + (r.stdout or "")[:200]}

def check_url(url):
    """★ 宛先の検査。フクエス側と同じ規則（完全一致・https・ポートなし・ユーザー情報なし）。"""
    u = urlparse(url)
    if u.scheme != "https":      return "https 以外は投げない: %s" % u.scheme
    if u.username or u.password: return "ユーザー情報つきURLは投げない"
    if u.port:                   return "ポート指定つきURLは投げない"
    if u.hostname not in ALLOWED_HOSTS:
        # ★ 前方一致・後方一致で書かないこと（ranking-deli.jp.evil.com が通る）
        return "許可していない宛先: %s" % u.hostname
    if u.hostname in ADMIN_ONLY_HOSTS:
        # ★ 第2173便: 管理画面だけ。「..」「.」や % で場所をずらす形も通さない（curl が畳んで別の場所になる）
        p = u.path or ""
        if (not p.startswith(ADMIN_ONLY_PATH)) or "/../" in p or "/./" in p or p.endswith("/..") or "%" in p or "//" in p or "\\" in p:
            return "この宛先は管理画面（%s）だけ: %s" % (ADMIN_ONLY_PATH, u.hostname)
    return None

def is_video_url(url):
    u = urlparse(url)
    return u.hostname == VIDEO_HOST and u.path.startswith(VIDEO_PATH_PREFIX)

def check_file_url(url):
    """★ 画像の取り先の検査。フクエス側（relayMultipart.ts）と同じ規則。"""
    u = urlparse(url)
    if u.scheme != "https":      return "https 以外から取らない: %s" % u.scheme
    if u.username or u.password: return "ユーザー情報つきURLから取らない"
    if u.port:                   return "ポート指定つきURLから取らない"
    # ★ 第1840便: 動画は Supabase の署名付き URL（conecf-videos バケットだけ・.. を含まない）
    if u.hostname == VIDEO_HOST:
        if not u.path.startswith(VIDEO_PATH_PREFIX) or ".." in u.path:
            return "取りに行ってよい動画の置き場ではない: %s" % u.path[:60]
        return None
    if u.hostname not in FILE_HOSTS:
        return "取りに行ってよい先ではない: %s" % u.hostname
    if u.path != FILE_PATH:
        return "取りに行く口ではない: %s" % u.path[:60]
    return None

def fetch_file(url, dest):
    """★ フクエスから画像を1つ取ってくる。★ 中身は見ない。サイズだけ守る。"""
    try: os.remove(dest)
    except OSError: pass
    r = subprocess.run(
        ["curl", "-s", "--max-time", "60", "--max-filesize", str(FILE_MAX_BYTES),
         "-H", "Authorization: Bearer " + SECRET,
         "-o", dest, "-w", "%{http_code}", url],
        capture_output=True, text=True)
    code = (r.stdout or "0").strip()
    if code != "200":
        raise Exception("画像を取れなかった（%s）" % code)
    if not os.path.exists(dest) or os.path.getsize(dest) == 0:
        raise Exception("画像が空だった")

def video_cache_path(url):
    """★ 置き場（バケットの中のパス）から、VPS の手元のファイル名を決める（署名の部分は使わない）"""
    key = urlparse(url).path[len(VIDEO_PATH_PREFIX):]
    safe = "".join(c if (c.isalnum() or c in "._-") else "_" for c in key)[:200]
    return os.path.join(VIDEO_CACHE, safe)

def fetch_video(url):
    """★ 動画を手元に置いて使い回す。★ 無ければ Supabase から取る（署名付き URL なので鍵は付けない）"""
    os.makedirs(VIDEO_CACHE, exist_ok=True)
    # ★ 古い動画を片づける（7日使っていないもの）
    now = time.time()
    for n in os.listdir(VIDEO_CACHE):
        fp = os.path.join(VIDEO_CACHE, n)
        try:
            if now - os.path.getmtime(fp) > VIDEO_CACHE_DAYS * 86400: os.remove(fp)
        except OSError: pass
    dest = video_cache_path(url)
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        os.utime(dest, None)   # ★ 使った印（7日の数え直し）
        return dest
    tmp = dest + ".part"
    r = subprocess.run(
        ["curl", "-s", "--max-time", str(MAX_TIME_VIDEO), "--max-filesize", str(VIDEO_MAX_BYTES),
         "-o", tmp, "-w", "%{http_code}", url],
        capture_output=True, text=True)
    code = (r.stdout or "0").strip()
    if code != "200" or not os.path.exists(tmp) or os.path.getsize(tmp) == 0:
        try: os.remove(tmp)
        except OSError: pass
        raise Exception("動画を取れなかった（%s）" % code)
    os.replace(tmp, dest)
    return dest

def send(job):
    """駅ちかへ1回投げて、(status, headers, body) を返す。"""
    for f in (HDR, BDY):
        try: os.remove(f)
        except OSError: pass

    req = job["request"]
    mp = req.get("multipart")
    has_video = bool(mp) and any(is_video_url(f.get("url", "")) for f in (mp.get("files") or []))
    args = ["curl", "-s", "--max-time", str(MAX_TIME_VIDEO if has_video else MAX_TIME), "-D", HDR, "-o", BDY,
            "-w", "%{http_code}", "-X", req["method"], req["url"]]
    for k, v in (req.get("headers") or {}).items():
        # ★ ファイル付きのときは content-type を渡さない（境界は curl が付ける）
        if mp and k.lower() == "content-type": continue
        args += ["-H", "%s: %s" % (k, v)]
    # ★ リダイレクトを追わない（-L を付けない）。302 と Location は
    #   フクエス側が見て判断する。ここで追うと「中身を理解しない」が崩れる。
    body = req.get("body") or ""
    tmpfiles = []
    try:
        if mp:
            # ── ★ 第106便: ファイル付き POST。フクエスから取って -F で投げる ──
            #   ★ 文字の項目は --form-string（★ -F だと先頭の @ や < がファイル扱いになる）
            for k, v in (mp.get("fields") or {}).items():
                args += ["--form-string", "%s=%s" % (k, v)]
            for i, f in enumerate(mp.get("files") or []):
                ng = check_file_url(f["url"])
                if ng: raise Exception("画像の取り先を拒否: " + ng)
                if is_video_url(f["url"]):
                    # ★ 第1840便: 動画（手元に置いて使い回す＝ tmpfiles に入れない）
                    if f.get("contentType") not in VIDEO_TYPES: raise Exception("送れない動画の種類: %s" % str(f.get("contentType"))[:40])
                    dest = fetch_video(f["url"])
                else:
                    dest = FILE_TMP + str(i)
                    fetch_file(f["url"], dest)
                    tmpfiles.append(dest)
                # ★ filename と type はフクエス側で英数字に限ってある（; や " が入らない）
                args += ["-F", "%s=@%s;type=%s;filename=%s" % (f["field"], dest, f["contentType"], f["filename"])]
            r = subprocess.run(args, capture_output=True, text=True)
        elif req["method"] == "POST":
            args += ["--data-binary", "@-"]
            r = subprocess.run(args, input=body, capture_output=True, text=True)
        else:
            r = subprocess.run(args, capture_output=True, text=True)
    finally:
        # ★ 画像を VPS に残さない（秘密ではないが、置き場を作らない）
        for t in tmpfiles:
            try: os.remove(t)
            except OSError: pass

    code = (r.stdout or "0").strip()
    status = int(code) if code.isdigit() else 0

    headers = {}
    try:
        with open(HDR, "r", errors="replace") as f:
            for line in f:
                if ":" not in line: continue
                k, v = line.split(":", 1)
                k = k.strip().lower(); v = v.strip()
                if k == "set-cookie":
                    headers.setdefault("set-cookie", []).append(v)
                else:
                    headers[k] = v
    except OSError:
        pass

    raw = b""
    try:
        with open(BDY, "rb") as f:
            raw = f.read()
    except OSError:
        pass
    return status, headers, base64.b64encode(gzip.compress(raw)).decode("ascii")

deadline = time.time() + SPAN
picked = 0
empty = 0
while time.time() < deadline:
    got = call(BASE + "/api/relay/lease", {})
    if not got.get("ok"):
        log("lease 失敗: %s" % str(got.get("error"))[:200]); break
    job = got.get("job")
    if not job:
        # ★ 0件のときも理由が返ってくる（フクエス側でそう作ってある）
        empty += 1
        # ★★★ 空振りで居座らない。
        #   毎分起動して50秒ポーリングし続けると、ジョブが無い日でも
        #   1日1万回以上フクエスを叩くことになる（関数呼び出しの空回り）。
        #   ・この周でまだ1件も扱っていない → すぐ抜ける（次の分の周で拾う。最大60秒待ち）
        #   ・扱ったあとの空振り → 2回続いたら抜ける（続きのジョブを取りこぼさないため）
        #   ★ 出勤の書き込みは1日数回。待ち時間より、空回りを減らすほうが大事。
        if picked == 0 or empty >= 2:
            break
        time.sleep(IDLE_SLEEP); continue
    empty = 0

    picked += 1
    jid = job["id"]
    ng = check_url(job["request"]["url"])
    if ng:
        log("job %s を拒否: %s" % (jid, ng))
        call(BASE + "/api/relay/result", {"jobId": jid, "error": "VPS側のallowlistで拒否: " + ng})
        continue

    try:
        status, headers, packed = send(job)
    except Exception as e:
        log("job %s 送信で例外: %s" % (jid, str(e)[:200]))
        call(BASE + "/api/relay/result", {"jobId": jid, "error": "VPS側で例外: " + str(e)[:200]})
        continue

    # ★ 中身は見ない。purpose も url も出さない（ログに秘密や宛先の詳細を残さない）
    log("job %s -> %d (%d bytes packed)" % (jid, status, len(packed)))
    res = call(BASE + "/api/relay/result",
               {"jobId": jid, "status": status, "headers": headers, "bodyPacked": packed})
    if not res.get("ok"):
        log("result 受け取り拒否: %s" % str(res.get("note") or res.get("error"))[:200])

    # ★ 相手が「重い」と言ってきたら引く（禁則273）。結果は返したうえで止める。
    # ★★★ 第2092便（2026-12-03）: 引くのは【駅ちか（ranking-deli.jp）】の 429／5xx のときだけ。
    #   12/3 0:00〜2:20、エステ魂のメンテナンス（503）を受けるたびに relay が10分止まり、全店・全サイトの更新が20〜35分遅れた
    #   （オイルクエスト様の時刻指定の上位表示が4回抜け、コネクト様のはじめての風俗アルバイトは 0:01 の回が 01:33）。
    #   ★ この止め方は、import.sh（駅ちかの取り込み）と同じ印（import.backoff）を使う【駅ちか向け】のもの。
    #   ★ ほかのサイトの不調は、そのサイトの流れだけが止まればよい（フクエス側が、ログイン失敗の続いたサイトだけ間をあける）。
    host = urlparse(job["request"]["url"]).hostname
    if (status == 429 or 500 <= status <= 599) and host != BACKOFF_HOST:
        log("job %s: %s が %d を返した（駅ちか以外なので relay は止めない）" % (jid, host, status))
    elif status == 429 or 500 <= status <= 599:
        with open(BACKOFF_FILE, "w") as f:
            f.write(str(int(time.time()) + (BACKOFF_SEC if status == 429 else BACKOFF_SEC_5XX)))
        # ★★★★★ 【第256便】目印 [BACKOFF] を入れる。★ import.sh と揃えた（同じことを別の言葉で書かない）。
        #   ★ url は出さない方針のまま（★ ログに宛先の詳細を残さない）。★ 揃えたのは【目印と語順】だけ。
        log("★★★ [BACKOFF] 開始: relay が 駅ちか の %d を受けた。%d分停止する（解除: rm %s）" % (status, (BACKOFF_SEC if status == 429 else BACKOFF_SEC_5XX) // 60, BACKOFF_FILE))
        break

# ★ 生存の記録は「育たない1ファイル」に。ログには何も書かない。
try:
    with open(HEARTBEAT, "w") as f:
        f.write("%s picked=%d\n" % (time.strftime("%F %T"), picked))
except OSError as e:
    log("heartbeat を書けない: %s" % str(e)[:120])

# ★ 何もなかった周は黙る。仕事をした周だけ1行残す。
if picked:
    log("この周で扱ったジョブ: %d 件" % picked)
PY
