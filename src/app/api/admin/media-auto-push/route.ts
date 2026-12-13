import { NextResponse } from 'next/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { startRelayFlow } from '@/app/lib/media/relayFlow';
import { loadWorkInputHash } from '@/app/lib/media/workInputHash';
import { canSkipAutoPush } from '@/lib/workInputHash';
import { staggerNotBefore } from '@/lib/relayStagger';
import { recordMediaAudit } from '@/app/lib/media/mediaAudit';
import { mirrorOneTherapistToSlot } from '@/app/lib/media/slotMirror';
import {
  isDueForAutoPush,
  lastAutoAttemptAt,
  shouldGiveUpAuto,
  pushOutcomesForGiveUp,
  AUTO_GIVE_UP_STREAK,
} from '@/lib/mediaLinkMode';

// ── 自動反映の周（第48便・設計メモ 追記14）─────────────────────────────
//   POST /api/admin/media-auto-push  (Authorization: Bearer <CRON_SECRET>)
//   body: { apply?: boolean }
//
// ★★★ この周は【link_mode='write_auto' の枠】だけを見る。
//   その状態にできるのは「いまの向きになってから1回でも反映が成功している枠」だけ（§54）。
//   ★ 実弾が0回のあいだは対象が0件。**このエンドポイントを置いても何も起きない。**
//
// ★★ 第1245便（2026-10-06・カッキーさんの決定＝案B）: フクエス側の出勤が前回同期したときから変わっていない枠は、相手サイトへ行かない。
//   指紋は lib/workInputHash.ts、記録は salon_import_sources.auto_synced_hash / auto_synced_at（追加SQL_第1245便）。
//   ★ 同期が24時間より古い・営業日が変わった（指紋が変わる）ときは行く。★ 2026-10-06 に crontab へ入れた（それまで周は動いていなかった）。
//
// ★★ apply 既定 false（試し打ち）。何件やるつもりかだけ返す。
//   relay-purge・取り込みと同じ作法。★ 最初は apply なしで数を見ること。
//
// ★ 送るのはこの周ではない。ここは中継ジョブを積むだけで、実際に駅ちかを叩くのは
//   毎分の relay.sh（VPS）。★ だから VPS 側に新しい実装は要らない。**crontab に1行だけ。**
//
// crontab（VPS。周期の意味は §57）:
//   ★ 第1500便（2026-10-15・カッキーさん）: 5,35 → 10分ごと。相手サイトへ行くかは指紋（変更なしなら行かない）と20分の間隔で決まるので、
//     行く回数は増えない（DB を見る回数だけ増える）。busy で断られた回の取り戻しが 最長30分 → 最長10分 に。VPS の crontab は 10/15 09:00 に置き換え済み。
//   5,15,25,35,45,55 * * * * set -a; . /root/import.env; /usr/bin/curl -s -X POST https://fukues.com/api/admin/media-auto-push -H "Authorization: Bearer $CRON_SECRET" -H "Content-Type: application/json" -d '{"apply":true}' >> /root/import.log 2>&1
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Row = { salon_id: number; provider: string; slot: number };
// ★ 第1245便: 前回「同期できた」ときの指紋と時刻（列は 追加SQL_第1245便）。★ 列が無い（SQL 未適用）なら読めない＝今までどおり毎周行く
type SyncRow = { salon_id: number; provider: string; slot: number; auto_synced_hash: string | null; auto_synced_at: string | null };

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: 'CRON_SECRET is not set' }, { status: 500 });
  if (req.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });

  let body: { apply?: unknown } = {};
  try { body = (await req.json()) as typeof body; } catch { /* body なしでも動く */ }
  const apply = body.apply === true;

  const svc = createServiceClient();
  const now = new Date();

  const { data: sources, error } = await svc
    .from('salon_import_sources')
    .select('salon_id, provider, slot, salons!inner(conecf_enabled_at)')
    .eq('is_enabled', true)
    .eq('link_mode', 'write_auto')
    // ★★ 第781便（カッキーさん）: コネックエフに切り替えている店だけ（★ 運営が SQL で conecf_enabled_at を null に戻した店へは送らない）
    .not('salons.conecf_enabled_at', 'is', null);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });

  const rows = (sources ?? []) as Row[];

  // ★★ 第1245便（2026-10-06・カッキーさんの決定＝案B）: フクエス側の出勤が【前回同期したときから変わっていない】店は、相手サイトへ行かない。
  //   ★ 相手サイトへの負荷と目立ち方を抑える（ベンリーは1日1回）。反映の速さ（30分以内）は保つ。
  //   ★ 同期が24時間より古ければ指紋が同じでも行く（相手側で手で直されたぶんを拾う）。営業日が変わると指紋も変わる＝毎朝6時台の周は必ず行く。
  //   ★ 指紋が読めない・列が無い（SQL 未適用）ときは今までどおり行く（★ 読み取りの不調で送信を止めない）。
  const syncOf = new Map<string, SyncRow>();
  {
    const { data: syncRows, error: syncErr } = await svc
      .from('salon_import_sources')
      .select('salon_id, provider, slot, auto_synced_hash, auto_synced_at')
      .eq('is_enabled', true).eq('link_mode', 'write_auto');
    if (syncErr) console.error('[auto-push] 同期済みの印を読めなかった（SQL 未適用?）。今までどおり毎周行く:', syncErr.message);
    for (const r of (syncRows ?? []) as SyncRow[]) syncOf.set(`${r.salon_id}/${r.provider}#${r.slot}`, r);
  }

  const started: string[] = [];
  const skipped: Array<{ target: string; why: string }> = [];
  const gaveUp: string[] = [];
  /** ★ 第1681便: 枠2以降を「枠1と同じ」にそろえるために、この周で登録を始めた方 */
  const mirrored: Array<{ target: string; name: string; remaining: number }> = [];

  for (const r of rows) {
    const target = `${r.salon_id}/${r.provider}#${r.slot}`;

    // ★ この枠の直近の書き込みまわりの記録。★ 新しい箱は作らない（§54）
    const { data: audit } = await svc
      .from('salon_media_audit')
      // ★ 第1273便: detail も読む（「変更なしで終わった回」と「同じ流れの行」を見分けるため・pushOutcomesForGiveUp）
      .select('event, outcome, created_at, detail')
      .eq('salon_id', r.salon_id).eq('provider', r.provider).eq('slot', r.slot)
      .in('event', ['plan_work', 'write_work'])
      .order('created_at', { ascending: false })
      .limit(20);

    const list = audit ?? [];
    // ★ 「前回いつ試したか」は plan_work / write_work のどちらでもよい。
    //   止まった回も【試した回】として数える。数えないと3分ごとに再挑戦してしまう。
    // ★★★ 第1276便: 【自動の周の】記録だけを見る（人が押した更新・確認で、次の周を見送らない）。
    //   物差しも 30分 → 20分（lib/mediaLinkMode.ts の AUTO_PUSH_MIN_GAP_MIN）。
    //   30分のままだと、記録が周の時刻より少しあとに付くぶん、次の周が【必ず】見送られて、反映が最長60分かかっていた。
    const lastAttemptAt = lastAutoAttemptAt(list.map((a) => ({ event: String(a.event), createdAt: String(a.created_at), detail: a.detail })));

    // ★★★ 連続で送れていないなら自動を切る（§56・第38便 relay_gave_up と同じ作法）。
    //   ★ 判定材料は write_work だけ。plan_work は「組んだ」であって「送った」ではない。
    //   ★★★ 第1273便: エステ魂の「変更なしで終わった回」（write_work 'stopped'）を失敗に数えない。同じ流れの行は1回と数える。
    //     数えていたので、変更の無い周が3回続くと、何も失敗していないのに自動が切れるところだった。
    const outcomes = pushOutcomesForGiveUp(list.map((a) => ({ event: String(a.event), outcome: String(a.outcome), detail: a.detail })));
    if (shouldGiveUpAuto(outcomes)) {
      gaveUp.push(target);
      if (apply) {
        // ★★★ 向きは変えない。自動だけ切る（§56）。
        //   ★ 勝手に 'read' へ戻すと、次の取り込みで店舗が入れた出勤が
        //     駅ちかの内容で上書きされて消える（§11-4）。**それは事故。**
        await svc.from('salon_import_sources')
          .update({ link_mode: 'write', updated_at: now.toISOString() })
          .eq('salon_id', r.salon_id).eq('provider', r.provider).eq('slot', r.slot);
        await recordMediaAudit({
          salonId: r.salon_id, provider: r.provider, slot: r.slot,
          event: 'link_mode_changed', outcome: 'stopped',
          summary:
            // ★ 第1277便: 「毎回ご承認」は、いまの画面に無い言葉。起きたことと、次にすることを言う
            AUTO_GIVE_UP_STREAK + '回続けて反映できなかったため、出勤の自動更新を止めました。' +
            '「出勤をサイトへ」で内容をご確認のうえ、もう一度自動更新にしてください',
          detail: { mode: 'write', from: 'write_auto', reason: 'auto_gave_up' },
          actor: 'system:auto-push',
        });
      }
      continue;
    }

    // ★ 周期（20分）と、フクエス側の材料の指紋（第1245便）を先に見る。
    //   ★★ 第1689便（2026-10-28）: 枠をそろえる登録（第1681便）より【出勤の送信を優先】する。
    //     第1681便は「登録を始めた周は出勤を次の周へ」だったが、39人を1周1人で登録している間（6時間以上）、毎周が登録になって
    //     出勤が一度も送られなかった（ラビリンス様の枠2: るい・さくらが結びついたのに本日出勤に出ない）。
    //     → 出勤を送る番（20分の周期が来ていて、材料が変わっている）はまず出勤。登録はそれ以外の周で1人ずつ進める。
    const due = isDueForAutoPush({ lastAttemptAt, now });
    let inputHash: string | null = null;
    try {
      inputHash = await loadWorkInputHash(svc, { salonId: r.salon_id, provider: r.provider, slot: r.slot, nowMs: now.getTime() });
    } catch (e) {
      console.warn('[auto-push] 指紋を作れなかった（今までどおり行く）', target, e instanceof Error ? e.message : 'unknown');
    }
    const sync = syncOf.get(target);
    const unchanged = !!(inputHash && sync && canSkipAutoPush({ hash: inputHash, syncedHash: sync.auto_synced_hash, syncedAt: sync.auto_synced_at, now }));
    const needWork = due && !unchanged;

    // ★★ 第1681便（2026-10-28・カッキーさん）: 駅ちかの枠2以降は「枠1と同じ」に自動でそろえる。
    //   ★ 枠1に結びついている公開中の方で、この枠に番号が無い方を、1周に1人ずつ「サイトへ登録」する（店舗様がボタンを押さなくてよい）。
    //   ★ 登録を始めた周は、この枠の出勤の送信は次の周に回す（同じ枠で2本は動かせない）。
    //   ★ 前の周の登録がまだ動いていれば busy で始まらない（failed）→ 出勤の判断へ進む（そちらも busy なら見送られるだけ）。
    //   ★ 全員そろっていれば何もしない（今までどおり出勤へ）。
    //   ★★ 第1689便: 出勤を送る番（needWork）の周は登録をしない＝出勤が先。登録は 20 分に1人のペースになる
    if (r.slot >= 2 && r.provider === 'ekichika' && !needWork) {
      const m = await mirrorOneTherapistToSlot(svc, { salonId: r.salon_id, provider: r.provider, slot: r.slot, notBefore: staggerNotBefore(started.length + mirrored.length, now), dryRun: !apply });
      if (m.kind === 'started') {
        mirrored.push({ target, name: m.name, remaining: m.remaining });
        skipped.push({ target, why: `枠1と同じにするため ${m.name} さんを登録中（残り ${m.remaining} 名）。出勤は次の周で` });
        continue;
      }
      if (m.kind === 'failed') {
        console.warn('[auto-push] 枠をそろえる登録を始められなかった', target, m.name, m.error);
        // ★ 失敗しても出勤の送信は今までどおり行く（結びついている方のぶんは送れる）
      }
    }

    if (!due) {
      skipped.push({ target, why: 'まだ周期が来ていない' });
      continue;
    }
    if (unchanged) {
      skipped.push({ target, why: 'フクエス側の出勤に変更なし（前回の同期から24時間以内）' });
      continue;
    }

    if (!apply) { started.push(target); continue; }

    try {
      // ★ 指紋は渡さない。人が見た内容が存在しないので照合しない（§53）
      const r2 = await startRelayFlow({
        salonId: r.salon_id, provider: r.provider, slot: r.slot,
        intent: 'work_auto',
        actor: 'system:auto-push',
        // ★ 第1245便: 同期できたら、この指紋を「同期済み」として記録する（app/lib/media/relayFlow.ts）
        ...(inputHash ? { autoInputHash: inputHash } : {}),
        // ★ 第1247便: 店舗ごとに 0〜3分ずらす（同じ瞬間に何店舗ぶんもログインしない）
        notBefore: staggerNotBefore(started.length, now),
        // ★ 第2117便: 枠がふさがっていたら断らずに順番待ち（エステ魂で出勤が30時間通らなかった）
        whenBusy: 'wait',
      });
      if (r2.ok) started.push(target);
      else skipped.push({ target, why: r2.note });
    } catch (e) {
      skipped.push({ target, why: (e as Error).message.slice(0, 200) });
    }
  }

  return NextResponse.json({
    ok: true,
    apply,
    autoSlots: rows.length,
    started: started.length,
    gaveUp: gaveUp.length,
    mirrored: mirrored.length,
    detail: { started, gaveUp, skipped, mirrored },
  });
}
