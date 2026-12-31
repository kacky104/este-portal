import { NextResponse } from 'next/server';
import { readEndedSalonIds } from '@/app/lib/opsStopServer';
import { revalidatePath } from 'next/cache';
import { createServiceClient } from '@/app/lib/supabase/service';
import { businessDateJSTFrom } from '@/lib/dutyStatus';
import { addDaysISO } from '@/lib/workPlan';
import { firstImportPhase, targetsStep } from '@/lib/conecfFirstImport';

// ── 外部媒体取り込み: 取得対象の一覧を返す＋前周ぶんの掃除（第28便／掃除は第34便）──────
// 中継役VPS（住宅系IPで駅ちかに到達できる）が毎時これを叩き、
// 返ってきた店舗ぶんだけ駅ちかのHTMLを取得して /api/import/ingest へ送る。
//   GET /api/import/targets  (Authorization: Bearer <CRON_SECRET>)
// VPS側の使い方:
//   1) このリストを受け取る
//   2) 各 shopUrl を取得 → 正規表現 /\/{externalId}\/(\d+)\// で個人ページIDを抽出
//   3) 各個人ページ（shopUrl + castId + '/'）を取得
//   4) POST /api/import/ingest { sourceId, todayISO, casts:[{castId, html}] }
//
// ★★★ mode（第36便・フェーズ4）— 毎時と1日1回で役割を分ける
//   GET /api/import/targets?mode=list … 毎時の周。listMode=true の店は個人ページを1件も取らず、
//     girlslist を1〜2ページ取って POST /api/import/ingest-list に送る（当日の出勤だけ）。
//   GET /api/import/targets            … 1日1回の周（既定・従来どおり）。個人ページで週間予定を維持。
//   ※ 引数なしが従来の挙動なので、VPSが古いままでも壊れない。
//   実測（第36便）: 1周 343リクエスト・約12分 → 毎時13リクエスト・約20秒 ＋ 1日1回330リクエスト。
//   もともとVPSは毎周 girlslist を取っていたのに、castId を抜いたあとHTMLを捨てていた。
//   その捨てていたHTMLに本日の出勤時刻・名前・年齢・サイズが全部載っていた。
//
// ★ 非表示店（salons.is_hidden=true）は必ず除外する（第31便）。
//   フクエスに店舗削除機能は無く、掲載終了した店は is_hidden で伏せて残す設計。
//   ここで絞らないと、掲載終了後も毎時05分に駅ちかを取りに行き、
//   「再掲載時にすぐ復活できるように」残してあるデータを裏で書き換え続けてしまう。
//
// ★★★ ここで「掃除」もやる理由（第34便・禁則234）
//   駅ちかの在籍一覧から消えた子は個人ページを取りに行かないので、最後に書かれた出勤が
//   永久に残る。これを倒す処理は「その店の1周が全部終わったあと」でないと打てない。
//   ingest の中では打てない —— VPSは10件ずつに割って送ってくる（禁則222）ので、
//   chunk 1 を処理した時点で残りを全員倒してしまうから。
//   いっぽう import.sh には flock が入っている（禁則231）ので、このAPIが叩かれた時点で
//   前の1周は必ず完全に終わっている。だから「1周の入口」であるここが唯一の安全な場所になる。
//   VPS側は1行も変えなくてよい。
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// 掃除の閾値。1店あたりの chunk の広がりは実測で数分（アイリス143名・15chunkで16:13〜16:14）、
// いっぽう前周に書かれた行は60分以上古い。30分はその中間で、両側に十分な余裕がある。
const SWEEP_MARGIN_MS = 30 * 60 * 1000;
// 1回で倒せる上限（その店の今日以降の有効な出勤に対する割合）。駅ちか側の一時的な不調で
// 在籍一覧が短く返ったとき、全員を休みに倒す事故を防ぐ（禁則207と同じ思想の安全弁）。
const SWEEP_MAX_RATIO = 0.3;

type SweepLog = { sourceId: number; salonId: number; swept: number; skipped?: string };

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: 'CRON_SECRET is not set' }, { status: 500 });
  if (req.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });

  // ★ mode（第36便・フェーズ4）
  //   'list' … 毎時の周。girlslist方式の店（listMode=true）は当日の掃除を
  //            /api/import/ingest-list が自分でやるので、ここでは掃除しない。
  //   'full' … 1日1回の周（既定）。従来どおり全店を「今日以降」で掃除する。
  //   ※ 引数なし＝'full'。VPSが古いままでも挙動が変わらないようにしてある。
  const mode = new URL(req.url).searchParams.get('mode') === 'list' ? 'list' : 'full';

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('salon_import_sources')
    .select('id, salon_id, provider, slot, external_id, shop_url, import_schedule, import_profile, create_missing, list_mode, import_interval_min, last_run_at, salons!inner(is_hidden, conecf_enabled_at)')
    .eq('is_enabled', true)
    // ★★★ 向きが 'read' の店だけ読みに行く（第45便・設計メモ §11-2）。
    //   'write' の店を読むと【自分が書いたものを読み戻す輪】ができる。
    //   ★ 条件で輪を止めているのではなく、link_mode が1列3値なので
    //     そもそも read と write が同時に立たない。ここはその1列を素直に見ているだけ。
    .eq('link_mode', 'read')
    .eq('salons.is_hidden', false)
    // ★ 第400便: コネックエフに切り替えた店は取り込まない（★ コネックエフで入れた出勤を上書きしないため）
    .is('salons.conecf_enabled_at', null)
    .order('id');

  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });

  // ★ 第2219便: 運営が掲載を終了した店（salon_ops_stops の level='ended'）は取り込まない。
  //   掲載終了のときセラピストを非公開にしてあるので、取り込みが新しい人を公開で足さないようにする。
  //   ★ 読めなかったときは外さない（readEndedSalonIds が空を返す）。操作を止めているだけの店（'ops'）は今までどおり取り込む。
  const endedSalonIds = await readEndedSalonIds(supabase);

  const all = (data ?? []).filter((s) => !endedSalonIds.has(Number(s.salon_id))).map((s) => ({
    sourceId: s.id,
    salonId: s.salon_id,
    provider: s.provider,
    slot: (s as unknown as { slot?: number | null }).slot ?? 1,   // ★ 同一媒体の何枠目か（第42便）
    externalId: s.external_id,
    shopUrl: s.shop_url,
    importSchedule: s.import_schedule,
    importProfile: s.import_profile,
    createMissing: s.create_missing,
    listMode: s.list_mode,
    intervalMin: (s.import_interval_min as number | null) ?? 60,
    lastRunAt: (s.last_run_at as string | null) ?? null,
  }));

  // ★★★ 取り込み間隔でふるいにかける（第36便・禁則271）
  //   crontab は15分ごとに叩いてくるが、店ごとの import_interval_min を満たさない店は返さない。
  //   これで「頻度は上げたまま、総量は店舗ごとに制御する」ができる。プランの差にも使える。
  //   ★ mode=full（1日1回・03:20）は週間予定の維持が目的なので間隔を無視して全店を回す。
  //   ★ MARGIN を引いているのは、cron の刻みと間隔がぴったりのときに1回飛ぶのを防ぐため。
  //     例: 15分間隔の店を15分ごとの cron で回すと、処理時間ぶんだけ毎回足りずに
  //     30分に1回になってしまう。
  const MARGIN_MS = 2 * 60 * 1000;
  const nowMs = Date.now();
  const skippedByInterval: Array<{ sourceId: number; salonId: number; intervalMin: number; 経過分: number }> = [];
  const targets = mode === 'full' ? all : all.filter((t) => {
    const last = t.lastRunAt ? new Date(t.lastRunAt).getTime() : 0;
    const elapsed = nowMs - last;
    if (elapsed >= t.intervalMin * 60 * 1000 - MARGIN_MS) return true;
    // ★ 0件を報告するときは0の理由が読み取れる形にする（第35便の反省6）。
    skippedByInterval.push({ sourceId: t.sourceId, salonId: t.salonId, intervalMin: t.intervalMin, 経過分: Math.floor(elapsed / 60000) });
    return false;
  });

  // ── 前周ぶんの掃除 ────────────────────────────────────────────────
  // 有効化は環境変数で行う（IMPORT_SWEEP=on）。既定は off なので、デプロイしただけでは
  // 挙動が変わらない。imported_at が毎時ちゃんと更新されるのを1周ぶん見てから on にすること。
  // 止めたくなったら Vercel の環境変数から IMPORT_SWEEP を消して Redeploy するだけでよい。
  const sweep: SweepLog[] = [];
  if (process.env.IMPORT_SWEEP === 'on') {
    // ★★★ 「今日」は【営業日】（朝6時区切り・第187便・2026-09-06）。★ 正本は dutyStatus.businessDateJSTFrom。
    //   ★ 以前はここだけ暦日（0時切替）で書いていた。深夜0〜6時は「今日」が営業日より1日先に行くので、
    //     まだ営業中の当日ぶん（schedule_date = 営業日）が掃除の対象から外れていた（★ 倒しすぎる向きではない）。
    //   ★ 第149〜151便で「深夜だけ1日ずれる」を踏み、送る側・読む側を営業日にそろえた。★ ここが最後の1か所。
    //   ★ ingest / ingest-list が書く schedule_date も営業日（import.sh の TODAY）なので、同じ物差しで読む。
    const todayISO = businessDateJSTFrom(Date.now());
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    let touched = 0;

    for (const t of targets) {
      const log: SweepLog = { sourceId: t.sourceId, salonId: t.salonId, swept: 0 };

      // ★ girlslist方式の店を毎時ここで掃除してはいけない（第36便）。
      //   この掃除は「今日以降」の行を見るが、その店の明日以降の行は1日1回の full 周でしか
      //   更新されない。毎時打つと、明日以降の予定が丸ごと「古い」と判定されて倒れる。
      //   当日ぶんは ingest-list が「一覧に居ない＝在籍から消えた」で直接倒している。
      if (mode === 'list' && t.listMode) { log.skipped = 'list mode（当日ぶんは ingest-list が掃除する）'; sweep.push(log); continue; }

      // ★★ 第1124便: girlslist方式の店は、full の周でも【当日ぶんは見ない】（明日以降だけ）。
      //   ★ 当日の行は ingest-list（15分ごと）が「変わった行だけ」書くようになった（第1124便）。
      //     ★ 書かれなかった行の imported_at は朝の full 周のままなので、ここで imported_at の時刻で見ると
      //       「変わっていないだけの子」を古いと誤認して倒す。★ 当日ぶんの「消えた子」は ingest-list が一覧で判定する。
      //   ★ 明日以降の行は full 周（1日1回・全員ぶん書く）しか書かないので、今までどおり時刻で見てよい。
      const fromISO = t.listMode ? addDaysISO(todayISO, 1) : todayISO;

      // 安全弁1: 直近1時間に成功した回があり、失敗した回が無いこと。
      // 取得に失敗した周のあとで倒すと、届かなかったのを「消えた」と誤認する。
      const { data: runs } = await supabase
        .from('salon_import_runs')
        .select('status')
        .eq('source_id', t.sourceId)
        .gte('started_at', hourAgo);
      const statuses = (runs ?? []).map((r) => r.status as string);
      if (!statuses.includes('ok') || statuses.includes('error')) {
        log.skipped = 'no clean run in the last hour';
        sweep.push(log);
        continue;
      }

      const { data: ths } = await supabase.from('therapists').select('id').eq('salon_id', t.salonId);
      const ids = (ths ?? []).map((r) => r.id as number);
      if (ids.length === 0) { log.skipped = 'no therapists'; sweep.push(log); continue; }

      // その店の「直近の取り込み時刻」= 前周の最後の chunk が書いた時刻。
      const { data: newest } = await supabase
        .from('therapist_schedules')
        .select('imported_at')
        .in('therapist_id', ids)
        .gte('schedule_date', fromISO)
        .not('imported_at', 'is', null)
        .order('imported_at', { ascending: false })
        .limit(1);
      const latest = newest?.[0]?.imported_at as string | undefined;
      if (!latest) { log.skipped = 'no imported rows yet'; sweep.push(log); continue; }
      const cutoff = new Date(new Date(latest).getTime() - SWEEP_MARGIN_MS).toISOString();

      // 倒す候補。imported_at が NULL の行（＝人が入れた行）はここで確実に外れる。
      //
      // ★ 既知のトレードオフ（第34便）: ingest は cast.schedule.length > 0 のときだけ upsert する
      //   （禁則207の安全弁）。だから個人ページの解析に失敗した子は imported_at が更新されず、
      //   ここで倒される。ただし
      //     ・駅ちかのレイアウト変更で全員が解析失敗 → 下の安全弁2（3割）が効いて中止される
      //     ・単発の取得失敗 → その子だけ1時間休みになるが、次の回で復活する（自己修復する）
      //   ので許容している。もし「解析失敗の子は触らない」を厳密にやりたくなったら、
      //   ingest 側で schedule が空でも imported_at だけは更新する形に変えること。
      const { data: stale } = await supabase
        .from('therapist_schedules')
        .select('id')
        .in('therapist_id', ids)
        .gte('schedule_date', fromISO)
        .not('imported_at', 'is', null)
        .lt('imported_at', cutoff)
        .eq('is_active', true);
      const staleIds = (stale ?? []).map((r) => r.id as number);
      if (staleIds.length === 0) { sweep.push(log); continue; }

      // 安全弁2: 一度に倒しすぎない。
      const { count, error: cntErr } = await supabase
        .from('therapist_schedules')
        .select('id', { count: 'exact', head: true })
        .in('therapist_id', ids)
        .gte('schedule_date', fromISO)
        .eq('is_active', true);
      // ★★ 第2212便（2026-12-31）: 数えられなかった回は倒さない。
      //   これまでは count が null → live=0 → 下の「3割」の安全弁が働かないまま倒していた。
      if (cntErr || count == null) {
        log.skipped = 'could not count live rows（安全弁を確かめられないので、この回は倒さない）' + (cntErr ? ': ' + cntErr.message : '');
        sweep.push(log);
        continue;
      }
      const live = count ?? 0;
      if (live > 0 && staleIds.length / live > SWEEP_MAX_RATIO) {
        log.skipped = `too many (${staleIds.length}/${live}) — 駅ちか側の不調を疑うこと`;
        sweep.push(log);
        continue;
      }

      // 倒す。行は消さない（is_active=false にするだけ）ので、updated_at で後から追える。
      const { error: upErr } = await supabase
        .from('therapist_schedules')
        .update({ is_active: false, start_time: null, end_time: null, updated_at: new Date().toISOString() })
        .in('id', staleIds);
      if (upErr) { log.skipped = upErr.message; sweep.push(log); continue; }

      log.swept = staleIds.length;
      touched += staleIds.length;
      sweep.push(log);
    }

    // 倒した行があれば公開ページを無効化する（禁則227: ルート雛形＋layout）。
    if (touched > 0) {
      revalidatePath('/salon/[id]', 'layout');
      revalidatePath('/hp/[slug]', 'layout');
      revalidatePath('/therapist/[id]', 'layout');
      revalidatePath('/area/[slug]', 'page');
      revalidatePath('/');
    }
  }

  // ── ★★ 第406便: コネックエフ「駅ちかから最初に1回だけ取り込む」──────────────
  //   ★ 掃除（上）が終わってから足す。★ この店は掃除の対象にしない（1回きりの周で「消えた子」を判定しない）。
  //   ★ listMode=false で返す → import.sh は個人ページ（週間予定）を取って /api/import/ingest へ送る（★ VPS は変えない）。
  //   ★ 間隔（import_interval_min）も mode も見ない。★ 押されたら次の周で1回だけ。
  const first = await collectFirstImport(supabase);
  // ★★ 第427便: 写真だけ取り込む（1回）。★ 同じ店を2回渡さない（最初の1回が渡された店は除く）
  const photo = await collectFirstImport(supabase, 'photo', new Set(first.targets.map((t) => t.salonId)));
  const allTargets = [...targets, ...first.targets, ...photo.targets];

  return NextResponse.json({ ok: true, mode, count: allTargets.length, targets: allTargets, skippedByInterval, sweep, firstImport: first.log, photoImport: photo.log }, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

type Svc = ReturnType<typeof createServiceClient>;
type FirstTarget = {
  sourceId: number; salonId: number; provider: string; slot: number; externalId: string; shopUrl: string;
  importSchedule: boolean; importProfile: boolean; createMissing: boolean; listMode: false;
  intervalMin: number; lastRunAt: string | null; firstImport: true;
};

/**
 * ★★ 第406便: 「駅ちかから最初に1回だけ取り込む」の店を集める。
 *   ・順番待ち（started が空）→ started を入れて、その店の駅ちか枠を返す
 *   ・取り込み中（started あり・done が空）→ done を入れる（★ import.sh は flock があるので、ここが呼ばれた時点で前の周は終わっている）
 * ★ 失敗してもふだんの取り込みは止めない（log に残すだけ）。
 */
async function collectFirstImport(
  supabase: Svc, kind: 'first' | 'photo' = 'first', busy: Set<number> = new Set(),
): Promise<{ targets: FirstTarget[]; log: Array<Record<string, unknown>> }> {
  const log: Array<Record<string, unknown>> = [];
  // ★★ 第427便: 「写真だけ取り込む」も同じ3列の形（conecf_photo_import_*）。★ 列名だけ差し替える
  const col = kind === 'photo'
    ? { req: 'conecf_photo_import_requested_at', start: 'conecf_photo_import_started_at', done: 'conecf_photo_import_done_at' } as const
    : { req: 'conecf_import_requested_at', start: 'conecf_import_started_at', done: 'conecf_import_done_at' } as const;
  const { data: salonsRaw, error } = await supabase
    .from('salons')
    .select('id, conecf_enabled_at, conecf_import_requested_at, conecf_import_started_at, conecf_import_done_at, ' + col.req + ', ' + col.start + ', ' + col.done)
    .eq('is_hidden', false)
    .not('conecf_enabled_at', 'is', null)
    .not(col.req, 'is', null)
    .is(col.done, null);
  if (error) { log.push({ error: error.message }); return { targets: [], log }; }
  const salons = (salonsRaw ?? []) as unknown as Array<Record<string, unknown>>;

  const targets: FirstTarget[] = [];
  const now = new Date().toISOString();
  for (const s of salons) {
    const salonId = Number(s.id);
    const step = targetsStep(firstImportPhase({
      requestedAt: (s[col.req] as string | null) ?? null,
      startedAt: (s[col.start] as string | null) ?? null,
      doneAt: (s[col.done] as string | null) ?? null,
    }));
    if (step === 'finish') {
      await supabase.from('salons').update({ [col.done]: now }).eq('id', salonId).is(col.done, null);
      log.push({ salonId, step: 'done' });
      continue;
    }
    if (step !== 'hand') continue;
    // ★ 写真だけ: 最初の1回が押されて終わっていない店は待つ（★ 同じ周で2回渡さない・最初の1回でも写真は入る）
    if (kind === 'photo' && (busy.has(salonId) || (s.conecf_import_requested_at && !s.conecf_import_done_at))) {
      log.push({ salonId, step: 'wait', note: '最初の取り込みが終わるのを待つ' });
      continue;
    }

    const { data: srcs, error: srcsErr } = await supabase
      .from('salon_import_sources')
      .select('id, salon_id, provider, slot, external_id, shop_url, last_run_at')
      .eq('salon_id', salonId)
      .eq('provider', 'ekichika')
      .not('shop_url', 'is', null)
      .not('external_id', 'is', null)
      .order('slot');
    // ★★ 第2212便（2026-12-31）: 読めなかった回は何も印を付けない（次の周でやり直す）。
    //   これまでは読めないと「駅ちかの店舗ページが登録されていない」と扱い、取り込まないまま done を入れていた。
    if (srcsErr || !srcs) { log.push({ salonId, step: 'skip', error: '駅ちかの枠を読めなかった: ' + (srcsErr?.message ?? 'no data') }); continue; }
    const list = srcs ?? [];
    // ★ started を先に入れる（★ 入れられなかったら渡さない＝ingest が受けないので空振りになるため）
    const { data: upd, error: upErr } = await supabase
      .from('salons')
      .update(list.length > 0 ? { [col.start]: now } : { [col.start]: now, [col.done]: now })
      .eq('id', salonId)
      .is(col.start, null)
      .select('id');
    if (upErr || !upd || upd.length === 0) { log.push({ salonId, step: 'skip', error: upErr?.message ?? 'already started' }); continue; }
    if (list.length === 0) { log.push({ salonId, step: 'done', note: '駅ちかの店舗ページが登録されていない' }); continue; }

    for (const t of list) {
      targets.push({
        sourceId: Number(t.id), salonId, provider: 'ekichika', slot: Number(t.slot ?? 1),
        externalId: String(t.external_id), shopUrl: String(t.shop_url),
        importSchedule: true, importProfile: true, createMissing: true, listMode: false,
        intervalMin: 60, lastRunAt: (t.last_run_at as string | null) ?? null, firstImport: true,
      });
    }
    log.push({ salonId, step: 'hand', sources: list.map((t) => Number(t.id)) });
  }
  return { targets, log };
}
