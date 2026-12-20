#!/usr/bin/env bash
set -uo pipefail

# ── サイトの見張り（第2165便・2026-12-21）────────────────────────────
#
# ★★★ このファイルは「リポジトリが正本、VPSがコピー」。relay.sh・import.sh と同じ作法。
#   配置（Windowsのリポジトリから・カッキーさん）:
#     scp scripts/sitewatch.sh root@160.251.174.184:/root/sitewatch.sh
#     ssh root@160.251.174.184 "chmod +x /root/sitewatch.sh"
#
# crontab（VPS・毎分）:
#   * * * * * set -a; . /root/import.env; /usr/bin/bash /root/sitewatch.sh >> /root/sitewatch.log 2>&1
#   ★ /root/import.env に次の2つを足す（値は Vercel の環境変数と同じ）:
#       RESEND_API_KEY=…
#       ADMIN_NOTIFY_EMAIL=…（運営の受け取りアドレス）
#   ★ どちらかが無くても見張りは動く（メールの代わりに sitewatch.log に「送れなかった」と書く）。
#
# ★ なぜ要るか：12/21 4:40〜5:00 ごろ、Vercel が一部のアクセスに 500/502（INTERNAL_UNEXPECTED_ERROR）を返し、
#   オイルクエスト様がコネックエフ・CRM を開けなかった。お店からの連絡で知った。
#   vps-watch・stall-watch は「中継が止まったか」を見るもので、サイトの 5xx は見ていなかった。
#
# ★★ なぜ VPS に置くか：Vercel が落ちているときに、Vercel の定期実行で Vercel を見張っても動かないため。
#   メールも Vercel を通さず、VPS から Resend へ直接送る。
#   （逆に VPS が止まったときは、Vercel 側の vps-watch が知らせる＝お互いに見張る形。）
#
# ★★ 限界：VPS（東京）からのアクセスは、ふつう Vercel の東京（hnd1）を通る。
#   12/21 は大阪（kix1）を通るアクセスだけ落ちていた可能性があり、その形の障害はここでは見えないことがある。
#   届いた拠点は x-vercel-id の頭（hnd1:: など）で分かるので、ログとメールに書く。
#
# 決まり：
#   - 3つのサイトを毎分1回ずつ開く。15秒で返らない・つながらない・5xx を「失敗」とする。
#     403/429（Vercel の Firewall やボット対策に止められた）は失敗に数えず、ログにだけ書く。
#   - 直近10回（約10分）のうち3回失敗したら、そのサイトについて「開きにくくなっています」のメール（1回だけ）。
#     12/21 は5分ごとの 5xx が全体の数%で、続けて落ちるとは限らなかったため、「続けて」ではなく「10回中3回」で見る。
#   - 知らせたあと、10回続けて開けたら「戻りました」のメール。
#   - メールが送れなかったときは印を付けない（次の分にもう一度送る＝知らせが漏れるより重なるほうを選ぶ。vps-watch と同じ）。
#   - ログは失敗・知らせ・戻りのときだけ書く（毎分の「問題なし」は書かない）。生きているかは
#     /root/sitewatch/heartbeat の更新時刻で分かる。
#
# 試すとき（メールを出さない・別の場所に状態を置く）:
#   SITEWATCH_DRY=1 SITEWATCH_DIR=/tmp/sw bash scripts/sitewatch.sh
#   SITEWATCH_SITES='test|テスト|https://example.invalid/' で見張る先を差し替えられる（「キー|名前|URL」を ; で区切る）。

DIR="${SITEWATCH_DIR:-/root/sitewatch}"
mkdir -p "$DIR"
exec 9>"$DIR/lock"
flock -n 9 || { echo "sitewatch: already running -> skip"; exit 0; }

python3 - "$DIR" <<'PY'
import json, os, sys, time, urllib.request, urllib.error, socket
from datetime import datetime, timezone, timedelta

DIR = sys.argv[1]
STATE = os.path.join(DIR, "state.json")
HEARTBEAT = os.path.join(DIR, "heartbeat")
JST = timezone(timedelta(hours=9))
DRY = os.environ.get("SITEWATCH_DRY") == "1"

WINDOW = 10        # 直近何回を見るか（毎分なので約10分）
FAIL_LIMIT = 3     # そのうち何回失敗したら知らせるか
RECOVER_OK = 10    # 知らせたあと、何回続けて開けたら「戻りました」か
TIMEOUT = 15

DEFAULT_SITES = "fukues|フクエス|https://fukues.com/;conecf|コネックエフ|https://conecf.com/;crm|フクエスCRM|https://fukuescrm.com/"
SITES = []
for part in os.environ.get("SITEWATCH_SITES", DEFAULT_SITES).split(";"):
    bits = part.strip().split("|")
    if len(bits) == 3:
        SITES.append(tuple(b.strip() for b in bits))

def now_jst():
    return datetime.now(JST)

def log(msg):
    print("%s %s" % (now_jst().strftime("%F %T"), msg), flush=True)

def load_state():
    try:
        with open(STATE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}

def save_state(st):
    tmp = STATE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False)
    os.replace(tmp, STATE)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    # ★ 3xx（ログイン画面へ回すなど）はそのまま「開けた」とする。転送先までは追わない。
    def redirect_request(self, *a, **k):
        return None

OPENER = urllib.request.build_opener(NoRedirect)

def check(url):
    """(code, 秒, x-vercel-id, x-vercel-error, 説明)。code 0 はつながらない・時間切れ。"""
    req = urllib.request.Request(url, headers={
        "User-Agent": "fukues-sitewatch/1.0 (+https://fukues.com)",
        "Cache-Control": "no-cache",
    })
    t0 = time.time()
    try:
        r = OPENER.open(req, timeout=TIMEOUT)
        code, hdr, note = r.status, r.headers, ""
        r.read(2048)
        r.close()
    except urllib.error.HTTPError as e:
        code, hdr, note = e.code, e.headers, ""
    except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, OSError) as e:
        reason = getattr(e, "reason", e)
        return 0, round(time.time() - t0, 1), "", "", str(reason)[:120]
    secs = round(time.time() - t0, 1)
    vid = (hdr.get("x-vercel-id") or "") if hdr else ""
    verr = (hdr.get("x-vercel-error") or "") if hdr else ""
    return code, secs, vid, verr, note

def send_mail(subject, lines):
    if DRY:
        log("[DRY] メール: %s\n  %s" % (subject, "\n  ".join(lines)))
        return True
    key = os.environ.get("RESEND_API_KEY", "")
    to = os.environ.get("ADMIN_NOTIFY_EMAIL", "")
    if not key or not to:
        log("メールを送れなかった（/root/import.env に RESEND_API_KEY か ADMIN_NOTIFY_EMAIL が無い）: %s" % subject)
        return False
    body = json.dumps({
        "from": "フクエス運営通知 <unei@send.fukues.com>",
        "to": to,
        "subject": subject,
        "text": "\n".join(lines),
    }).encode("utf-8")
    req = urllib.request.Request("https://api.resend.com/emails", data=body, method="POST", headers={
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json",
        "User-Agent": "fukues-sitewatch/1.0",
    })
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            if 200 <= r.status < 300:
                return True
            log("メールを送れなかった（Resend %s）: %s" % (r.status, subject))
    except urllib.error.HTTPError as e:
        log("メールを送れなかった（Resend %s %s）: %s" % (e.code, e.read(300).decode("utf-8", "replace"), subject))
    except Exception as e:
        log("メールを送れなかった（%s）: %s" % (str(e)[:120], subject))
    return False

def edge(vid):
    # x-vercel-id は「hnd1::iad1::xxxx」の形。頭が、アクセスが入った拠点。
    return vid.split("::")[0] if vid else "?"

st = load_state()
now = now_jst()
stamp = now.strftime("%m/%d %H:%M")

for key, name, url in SITES:
    s = st.get(key) or {"hist": "", "alerted_at": None, "fails": []}
    code, secs, vid, verr, note = check(url)
    blocked = code in (403, 429)
    failed = code == 0 or code >= 500
    s["hist"] = (s.get("hist", "") + ("x" if failed else "o"))[-WINDOW:]

    if failed:
        what = "つながらない（%s）" % note if code == 0 else "%s %s" % (code, verr or "")
        detail = "%s %s・%s秒・拠点 %s%s" % (stamp, what.strip(), secs, edge(vid), ("・" + vid) if vid else "")
        s["fails"] = (s.get("fails") or [])[-9:] + [detail]
        log("%s 失敗: %s（直近%d回中%d回）" % (name, detail, len(s["hist"]), s["hist"].count("x")))
    elif blocked:
        log("%s %s が返った（Firewall・ボット対策に止められた可能性。失敗には数えない）%s" % (name, code, (" " + vid) if vid else ""))

    n_fail = s["hist"].count("x")
    if not s.get("alerted_at") and n_fail >= FAIL_LIMIT:
        lines = [
            "%s（%s）が開きにくくなっています。" % (name, url),
            "",
            "直近%d分のうち%d回、開けませんでした（VPS から毎分確かめています）。" % (len(s["hist"]), n_fail),
            "",
            "失敗した回（時刻・返ってきたもの・かかった秒・入った拠点）:",
        ] + ["  " + f for f in s["fails"][-FAIL_LIMIT * 2:]] + [
            "",
            "・500/502 と INTERNAL_UNEXPECTED_ERROR は Vercel 側のエラーのことが多いです。",
            "  Vercel の障害情報: https://www.vercel-status.com/",
            "  Vercel の記録: https://vercel.com/kacky104s-projects/este-portal/observability/cdn-requests",
            "・戻ったら「戻りました」のメールが届きます。",
            "",
            "（VPS の /root/sitewatch.sh から。記録は /root/sitewatch.log）",
        ]
        if send_mail("【フクエス見張り】%s が開きにくくなっています" % name, lines):
            s["alerted_at"] = now.isoformat()
            log("%s 知らせた" % name)
    elif s.get("alerted_at") and len(s["hist"]) >= RECOVER_OK and "x" not in s["hist"][-RECOVER_OK:]:
        try:
            began = datetime.fromisoformat(s["alerted_at"])
            began_txt = began.astimezone(JST).strftime("%m/%d %H:%M")
            mins = int((now - began).total_seconds() // 60)
        except Exception:
            began_txt, mins = "?", -1
        lines = [
            "%s（%s）は、%d分続けて開けています。" % (name, url, RECOVER_OK),
            "",
            "知らせた時刻: %s%s" % (began_txt, ("（約%d分前）" % mins) if mins >= 0 else ""),
            "",
            "最後に失敗した回:",
        ] + ["  " + f for f in (s.get("fails") or [])[-3:]] + [
            "",
            "（VPS の /root/sitewatch.sh から）",
        ]
        if send_mail("【フクエス見張り】%s は戻りました" % name, lines):
            log("%s 戻った（知らせた %s）" % (name, began_txt))
            s["alerted_at"] = None
            s["fails"] = []
    st[key] = s

save_state(st)
with open(HEARTBEAT, "w") as f:
    f.write(now.isoformat() + "\n")
PY
