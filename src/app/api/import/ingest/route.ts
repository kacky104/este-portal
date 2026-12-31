import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createServiceClient } from '@/app/lib/supabase/service';
import { parseEkichikaCast, normalizeName } from '@/lib/ekichikaParse';
import { loadCastIds, rememberCastId, earliestCastLinkAt } from '@/lib/mediaCastIds';
import { importNewFaceOnCreate } from '@/lib/importNewFace';
import { acceptsFirstImport, pickFirstImportSchedule, fillEmptyProfile } from '@/lib/conecfFirstImport';
import { extractCastPhotos, planCastPhotoFollow, allowCastPhotoClear } from '@/lib/ekichikaCastPhotos';
import { importEkichikaCastPhotos } from '@/app/lib/media/ekichikaCastPhotoImport';

// ── 外部媒体取り込み: 個人ページHTMLを受けて解析・照合・反映（第28便）──────
// 中継役VPSが集めた個人ページの生HTMLを受け取り、
//   1) パーサーで {名前・年齢・サイズ・出勤} に変換
//   2) castId → 名前 の順でフクエスのセラピストと照合（名前は正規化して完全一致）
//      設定 create_missing が ON なら、どちらでも当たらなかった子を非公開で新規作成する（第35便）
//   3) 出勤を therapist_schedules に upsert
//      （出勤=時刻あり / 休み・未入力=is_active false。未入力の扱いは第30便で「触らない」から変更）
//   4) 年齢・サイズを therapists に update（設定でON時のみ）
//   5) 公開ページ（/salon・/hp・/therapist・トップ）を即時無効化
//   6) 実行結果を salon_import_runs に記録
//   POST /api/import/ingest  (Authorization: Bearer <CRON_SECRET>)
//   body: { sourceId:number, todayISO:'YYYY-MM-DD', casts:[{castId:string, html:string}] }
//
// ★ 原則: 「駅ちかが正本」の店舗だけ取り込む（A モード）。フクエスの手入力は上書きされる。
//   同名がフクエスに2人いる場合は誤更新を避けて両方スキップ（unmatched に記録）。
//
// ★★ create_missing（第35便・禁則242の解消）
//   駅ちかにいてフクエスにいない子を作る。作るのは salon_id・name・area・年齢・サイズ・castId だけで、
//   写真もキャッチも入らない。
//   ★★★ 第227便（2026-09-09・カッキーさんの決定）: **公開（is_active=true）＋新人（NEW）で作る**。
//     ★ 以前は is_active=false（非公開）で作り、オーナーが中身を入れてから公開する運用だったが、
//       誰も公開にしないまま溜まり続け、駅ちかの新人がフクエスに出ないという実害のほうが大きかった。
//     ★ 写真が無い子は第217便の既定画像（本人→店舗→運営）で出る。
//     ★ NEW は is_new_face=true ＋ new_face_since=いま。★ 期間の正本は src/lib/newFace.ts（60日）。
//   作られたことはサイトからは分からないので、salon_import_runs.created / created_names に残す。
//
// ★★ 照合に castId を使う理由（第35便）
//   名前だけで照合していると、フクエス側で名前を変えた子が「未登録」に見えて、
//   create_missing が重複レコードを静かに作ってしまう。castId が入っている子は castId を先に見る。
//   既存の子は import_cast_id が空なので、当面は実質これまでどおり名前照合で動く。
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type IngestBody = {
  sourceId?: number;
  todayISO?: string;
  casts?: Array<{ castId?: string; html?: string }>;
};

function isValidISO(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// ★ create_missing で作ってよい名前か（第35便）。
//   駅ちかには伏字がそのまま入っていることがある（アイリスに「〇〇」が実在した）。
//   これを作ると「〇〇」というセラピストが生まれてしまうので弾く。
//   ここで落ちた子は unmatched に理由つきで残るので、オーナーが手で登録すればよい。
const MASK_ONLY = /^[〇○●◯＊*xX×✕✖?？!！_＿\-ー–—\s]*$/;
function isCreatableName(raw: string): boolean {
  const name = raw.trim();
  if (!name) return false;
  if (name.length > 20) return false;   // 解析失敗で本文が丸ごと入った類を弾く
  if (MASK_ONLY.test(name)) return false;
  if (!normalizeName(name)) return false;
  return true;
}

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: 'CRON_SECRET is not set' }, { status: 500 });
  if (req.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });

  let body: IngestBody;
  try {
    body = (await req.json()) as IngestBody;
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid json' }, { status: 400 });
  }

  const sourceId = body.sourceId;
  const todayISO = body.todayISO;
  const casts = Array.isArray(body.casts) ? body.casts : [];
  if (typeof sourceId !== 'number' || !isValidISO(todayISO) || casts.length === 0) {
    return NextResponse.json({ ok: false, error: 'sourceId, todayISO, casts are required' }, { status: 400 });
  }

  const supabase = createServiceClient();

  // 1. 取り込み設定を読む
  const { data: source, error: srcErr } = await supabase
    .from('salon_import_sources')
    .select('id, salon_id, is_enabled, provider, slot, link_mode, import_schedule, import_profile, create_missing, salons!inner(is_hidden, area, conecf_enabled_at, conecf_import_requested_at, conecf_import_started_at, conecf_import_done_at, conecf_photo_import_requested_at, conecf_photo_import_started_at, conecf_photo_import_done_at)')
    .eq('id', sourceId)
    .single();
  if (srcErr || !source) return NextResponse.json({ ok: false, error: 'source not found' }, { status: 404 });
  // ★★ 第406便: コネックエフ「駅ちかから最初に1回だけ取り込む」の最中か。
  //   ★ 切り替え済み・targets が渡した・まだ done でない・駅ちか のときだけ true（src/lib/conecfFirstImport.ts）。
  //   ★ この間だけ、下の「有効でない／read でない／切り替え済み」の門を通す。★ それ以外は従来どおり。
  type ConecfRel = { conecf_enabled_at?: string | null; conecf_import_requested_at?: string | null; conecf_import_started_at?: string | null; conecf_import_done_at?: string | null; conecf_photo_import_requested_at?: string | null; conecf_photo_import_started_at?: string | null; conecf_photo_import_done_at?: string | null };
  const rel0 = (source as unknown as { salons?: ConecfRel | ConecfRel[] | null }).salons;
  const s0 = Array.isArray(rel0) ? rel0[0] : rel0;
  const firstImport = acceptsFirstImport({
    enabledAt: s0?.conecf_enabled_at ?? null,
    requestedAt: s0?.conecf_import_requested_at ?? null,
    startedAt: s0?.conecf_import_started_at ?? null,
    doneAt: s0?.conecf_import_done_at ?? null,
    provider: String((source as unknown as { provider?: string | null }).provider ?? 'ekichika'),
  });
  // ★★ 第427便: 「写真だけ取り込む（1回）」の最中か（★ 最初の1回と同じ判定を写真の3列で）。★ 最初の1回の最中ならそちらが優先（写真も入る）
  const photoOnly = !firstImport && acceptsFirstImport({
    enabledAt: s0?.conecf_enabled_at ?? null,
    requestedAt: s0?.conecf_photo_import_requested_at ?? null,
    startedAt: s0?.conecf_photo_import_started_at ?? null,
    doneAt: s0?.conecf_photo_import_done_at ?? null,
    provider: String((source as unknown as { provider?: string | null }).provider ?? 'ekichika'),
  });
  if (!firstImport && !photoOnly) {
    if (!source.is_enabled) return NextResponse.json({ ok: true, skipped: 'disabled' });
    // ★★ 向きが 'read' でない店は取り込まない（第45便・ingest-list と同じ二重の安全弁）。
    if ((source as unknown as { link_mode?: string }).link_mode !== 'read')
      return NextResponse.json({ ok: true, skipped: 'not-read-mode' });
    // ★ 第400便: コネックエフに切り替えた店は取り込まない（targets でも除外。★ 受け口でも二重に止める）
    if (s0?.conecf_enabled_at) return NextResponse.json({ ok: true, skipped: 'conecf-enabled' });
  }

  // ★ 非表示店（salons.is_hidden=true）は取り込まない（第31便）。
  //   targets 側でも除外しているが、VPSが古いリストを持っていた場合や
  //   手動実行に備えて受け口側でも止める（禁則207と同じ安全弁の考え方）。
  type SalonRel = { is_hidden?: boolean; area?: string | null };
  const salonRel = (source as unknown as { salons?: SalonRel | SalonRel[] | null }).salons;
  const salonRow: SalonRel | undefined = Array.isArray(salonRel) ? salonRel[0] : (salonRel ?? undefined);
  const isHidden = salonRow?.is_hidden === true;
  if (isHidden) return NextResponse.json({ ok: true, skipped: 'hidden' });
  const salonArea = salonRow?.area ?? null;
  // ★★★ 枠（第42便）。castId は枠ごとに別番号（第38便 §17-11）。ingest-list と同じ規則。
  const provider = String((source as unknown as { provider?: string | null }).provider ?? 'ekichika');
  const slot = Number((source as unknown as { slot?: number | null }).slot ?? 1);

  // 2. 実行ログ開始
  const { data: run } = await supabase
    .from('salon_import_runs')
    .insert({ source_id: sourceId, status: 'running', fetched: casts.length })
    .select('id')
    .single();
  const runId = run?.id as number | undefined;

  // 3. フクエスの在籍を読み、正規化名の索引を作る（同名は重複として記録）
  //    name に加えて import_aliases（取り込み用別名）も索引に載せる。
  //    駅ちか側だけ表記が違う子（例: 駅ちか「愛」⇔フクエス「アイ」）を名前を変えずに結びつける。
  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_aliases, import_cast_id, age, body_type, is_active')
    .eq('salon_id', source.salon_id);
  if (thErr) {
    if (runId) await supabase.from('salon_import_runs').update({ status: 'error', error: thErr.message, finished_at: new Date().toISOString() }).eq('id', runId);
    return NextResponse.json({ ok: false, error: thErr.message }, { status: 500 });
  }
  // ★ 第406便: 最初の1回で「空のときだけ埋める」「非公開には出勤を入れない」に使う
  const current = new Map<number, { age: string | null; bodyType: string | null; isActive: boolean }>();
  for (const t of therapists ?? []) {
    current.set(t.id as number, {
      age: t.age != null ? String(t.age) : null,
      bodyType: (t.body_type as string | null) ?? null,
      isActive: t.is_active !== false,
    });
  }
  let schedulesKept = 0;
  const byName = new Map<string, number>();      // 正規化名 → therapist_id
  const dupNames = new Set<string>();            // フクエス側で重複する正規化名
  for (const t of therapists ?? []) {
    const id = t.id as number;
    const raws = [t.name as string, ...((t.import_aliases as string[] | null) ?? [])];
    for (const raw of raws) {
      const key = normalizeName(raw);
      if (!key) continue;
      const existing = byName.get(key);
      // 同じ子の name と別名が同じ正規化名になるのは重複扱いにしない
      if (existing !== undefined && existing !== id) dupNames.add(key);
      else byName.set(key, id);
    }
  }

  // ★ castId の索引は「媒体×枠」で引く（第42便）。旧 import_cast_id は駅ちかの枠1としてのみ混ざる。
  const { maps: castMaps, error: castErr } = await loadCastIds(supabase, {
    therapists: (therapists ?? []) as Array<{ id: number; import_cast_id?: string | null }>,
    provider,
    slot,
  });
  if (castErr) {
    if (runId) await supabase.from('salon_import_runs').update({ status: 'error', error: castErr, finished_at: new Date().toISOString() }).eq('id', runId);
    return NextResponse.json({ ok: false, error: castErr, stage: 'cast-ids' }, { status: 500 });
  }
  const byCastId = castMaps.byCastId;             // castId → therapist_id
  const castIdOf = castMaps.castIdOf;             // therapist_id → いまの castId

  // ★ この chunk が書いた行の印（第34便・禁則234）。
  //   掃除処理（/api/import/targets）はこの列だけを見る。updated_at は手作業でも動くので使えない。
  //   VPSは10件ずつに割って送ってくる（禁則222）ので、chunk ごとに別の時刻が入る。
  //   掃除側は「その店の最新 imported_at から30分以上古い行」を対象にして chunk の差を吸収する。
  const importedAt = new Date().toISOString();

  const unmatched: string[] = [];
  /**
   * ★★★ 日付まわりで気になったこと（第153便・2026-09-05）。
   *   ★ unmatched（人が照合できなかった）とは**別の器**にする。混ぜると、どちらの話か読めなくなる。
   *   ★★ 空でないなら、こちらの「今日」と駅ちかの表がずれていたということ。
   *     ★ ずれても駅ちかに合わせて取り込んでいる（ekichikaParse）。★ 黙らせないためにここへ出す。
   */
  const dateNotes: string[] = [];
  const createdNames: string[] = [];
  let matched = 0;
  let schedulesUpserted = 0;
  let profilesUpdated = 0;
  let castIdFilled = 0;
  // ★★ 第1895便: 公開ページを作り直すのは【実際に何かが変わったとき】だけ（ingest-list の第1119便と同じ考え）。
  //   ★ 以前は毎回（10人ずつの chunk ごと・店ごと）サイト全体のキャッシュを捨てていて、Vercel の ISR Writes が増えていた。
  //   ★ 変わった＝新しく作った・出勤の中身が違う・年齢サイズが違う・写真を入れた／消した。
  //   ★ upsert 自体は今までどおり毎回する（imported_at を新しくしないと掃除の判定が狂う）。
  let pageChanged = false;
  const hm = (v: unknown): string | null => (v == null || v === '' ? null : String(v).slice(0, 5));
  // ★★ 第427便: 駅ちかの写真の取り込み（最初の1回・写真だけ）。★ 60秒の上限に近づいたら残りの人の写真は取らない（名前を残す）
  const startedMs = Date.now();
  const PHOTO_BUDGET_MS = 40_000;
  let photoPeople = 0;
  let photoSaved = 0;
  // ★ 第1101便: 駅ちか側の写真が変わって取り込み直した人数／0枚になって消した人数
  let photoRefreshed = 0;
  let photoCleared = 0;
  const photoNotes: string[] = [];
  // ★★ 第777便（カッキーさん）: フクエスリンク（駅ちかから反映）の周でも、写真が0枚の子は駅ちかの写真を取り込む。
  //   ★ 新人（この周で作った子）も、すでに既定画像で出ている子も（カッキーさんの決定 B）。
  //   ★ 出勤・年齢サイズを全員ぶん書き終えてから、最後にまとめて取る（★ 写真の時間で出勤が遅れない）。
  //   ★ 1枚でもフクエスに写真がある子は触らない（importEkichikaCastPhotos が直前にもう一度確かめる）。
  //   ★ 個人ページを読むのは1日1回の周だけ（毎時の list の周は ingest-list で、ここを通らない）。
  const readPhotoQueue: Array<{ therapistId: number; html: string; castId: string | undefined; name: string }> = [];
  const takePhotos = async (therapistId: number, html: string, castId: string | undefined, name: string, opt?: { follow?: boolean; allowClear?: boolean }) => {
    if (Date.now() - startedMs > PHOTO_BUDGET_MS) {
      photoNotes.push(name + (firstImport || photoOnly ? '（時間切れ・もう一度「写真を取り込む」で入ります）' : '（時間切れ・次の周で入ります）'));
      return;
    }
    const r = await importEkichikaCastPhotos(supabase, { therapistId, provider, slot, photos: extractCastPhotos(html, castId ?? null), follow: opt?.follow, allowClear: opt?.allowClear });
    if (r.kind === 'cleared') {
      photoCleared++;
    } else if (r.kind === 'saved') {
      photoPeople++; photoSaved += r.saved;
      if (r.refreshed) photoRefreshed++;
      if (r.failed.length > 0) photoNotes.push(name + '（枠' + r.failed.join('・') + 'は取れませんでした）');
      if (r.recordError) photoNotes.push(name + '（送った記録を書けませんでした: ' + r.recordError.slice(0, 60) + '）');
    } else if (r.kind === 'failed') {
      photoNotes.push(name + '（' + r.error.slice(0, 60) + '）');
    }
  };

  // 4. 個人ページごとに解析・照合・反映
  // ★ 第1257便: 新しく作る方に NEW を付けるか。★ 作る方が出たときに1回だけ読む（ふだんの周は読まない）。
  //   ★ 読めなかったときは今までどおり付ける。★ この chunk の途中で結びが増えても答えは変えない（最初に読んだ値で通す）。
  //   ★ 個人ページは10人ずつ届くが、2つ目以降の chunk では「最初の結びが数分前」と読めるので、同じ答え（付けない）になる。
  const rosterIdsAtStart = (therapists ?? []).map((t) => t.id as number);
  let newFaceMemo: boolean | null = null;
  const newFaceOnCreate = async (): Promise<boolean> => {
    if (newFaceMemo !== null) return newFaceMemo;
    const r = await earliestCastLinkAt(supabase, { therapistIds: rosterIdsAtStart, provider });
    if (r.error) console.warn('[ingest] 名簿の結びの時刻を読めなかった（NEW は今までどおり付ける）', r.error);
    newFaceMemo = r.error ? true : importNewFaceOnCreate(r.at);
    return newFaceMemo;
  };

  for (const c of casts) {
    if (!c.html) continue;
    const cast = parseEkichikaCast(c.html, todayISO);
    // ★ 日付のずれは【名前が取れる前】でも起きるので、ここで拾う（★ continue の前）
    for (const w of cast.scheduleWarnings) {
      const who = cast.name ? cast.name : 'castId ' + (c.castId ?? '不明');
      if (dateNotes.length < 50) dateNotes.push(who + ': ' + w);   // ★ 上限。全員ぶんで溢れさせない
    }
    if (!cast.name) continue;
    const key = normalizeName(cast.name);
    if (!key) continue;

    // 4-0. 照合: castId（確実）→ 名前（従来）の順に引く。
    //   castId が入っているのは第35便以降に新規作成した子だけなので、当面はほぼ名前照合で動く。
    let therapistId: number | undefined = c.castId ? byCastId.get(c.castId) : undefined;
    if (therapistId === undefined) {
      if (dupNames.has(key)) { unmatched.push(`${cast.name}（同名2名以上・自動更新を保留）`); continue; }
      therapistId = byName.get(key);
      // ★ 第1544便: 名前で当たった人に【別の castId】が入っている＝同じ名前の別人の可能性（辞めた子の名前の使い回し）。
      //   1日1回のこの周は一覧の全員を見ているとは限らないので、ここでは作らず【触らない】（作るのは ingest-list 側）。
      //   ★ 前の人に新しい子の出勤・プロフィールを書かないため。
      const oldCast = therapistId !== undefined ? castIdOf.get(therapistId) : undefined;
      if (therapistId !== undefined && c.castId && oldCast && oldCast !== c.castId) {
        unmatched.push(`${cast.name}（同じ名前の別人の可能性: 前の方 #${therapistId} は別の番号・自動更新を保留）`);
        continue;
      }
    }

    // 4-0b. どちらでも当たらなかった子。create_missing が ON なら作る（第35便）。
    //   ★ 第227便から【公開＋NEW】で作る。★ 決めごとは1か所（このファイル冒頭のコメント）。
    let isNew = false;
    if (therapistId === undefined) {
      if ((!source.create_missing && !firstImport) || photoOnly) { unmatched.push(cast.name); continue; }
      if (!isCreatableName(cast.name)) {
        unmatched.push(`${cast.name}（伏字・記号のみ・作成せず）`);
        continue;
      }
      const withNew = !firstImport && (await newFaceOnCreate());
      const { data: made, error: mkErr } = await supabase
        .from('therapists')
        .insert({
          salon_id: source.salon_id,
          name: cast.name.trim(),
          area: salonArea,
          is_active: true,                  // ★ 公開で作る（第227便）。★ 写真は既定画像で出る（第217便）。
          // ★ NEW を付ける（第227便）。★ 第406便: 最初の1回は付けない（★ すでに在籍している子なので・カッキーさんの決定）
          // ★ 第1257便: フクエスリンクでも、その店の最初の取り込みでは付けない（lib/importNewFace.ts）
          // ★ 第1258便: 一覧の周（ingest-list）は駅ちかの新人・体入の印で付ける。★ ここは個人ページしか読まず印が見えないので第1257便の決まりのまま。
          //   ★ ふだんは一覧の周（15分ごと）が先に作るので、ここで作るのはまれ（1日1回の周が先に新しい方を見つけたときだけ）。
          is_new_face: withNew,
          new_face_since: withNew ? importedAt : null,   // ★ NEW の起点。★ 期間の判定は isNewFaceActive（60日）
          age: source.import_profile || firstImport ? cast.age : null,
          body_type: source.import_profile || firstImport ? cast.bodyType : null,
        })
        .select('id')
        .single();
      if (mkErr || !made) {
        unmatched.push(`${cast.name}（作成失敗: ${mkErr?.message ?? 'unknown'}）`);
        continue;
      }
      therapistId = made.id as number;
      // ★ 新規作成した子の castId は、枠ごとの表に記録する（第42便）。
      if (c.castId) {
        await rememberCastId(supabase, { therapistId, provider, slot, castId: c.castId });
        castIdOf.set(therapistId, c.castId);
      }
      // 同じ chunk に同名がもう一度来ても二重に作らないよう、その場で索引へ入れる。
      byName.set(key, therapistId);
      if (c.castId) byCastId.set(c.castId, therapistId);
      createdNames.push(cast.name.trim());
      pageChanged = true;
      current.set(therapistId, { age: cast.age ?? null, bodyType: cast.bodyType ?? null, isActive: true });
      isNew = true;
    }

    if (!isNew) matched++;

    // ★★ castId の一括埋め（第36便）
    //   名前で当たった子のうち import_cast_id が空のものを埋めておくと、次回から castId 照合に乗る。
    //   「フクエス側で名前を変えた子が未登録に見えて重複が増える」（禁則249）を防ぐ。
    //   ★ 既に別の子がその castId を持っている場合は埋めない（取り違えを固定しないため）。
    if (!isNew && c.castId && !castIdOf.get(therapistId) && !byCastId.has(c.castId)) {
      // ★ 枠ごとの表へ。駅ちかの枠1なら旧列にも同じ値を写す（併存・第42便）。
      const { ok } = await rememberCastId(supabase, { therapistId, provider, slot, castId: c.castId });
      if (ok) {
        castIdOf.set(therapistId, c.castId);
        byCastId.set(c.castId, therapistId);
        castIdFilled++;
      }
    }

    // ★★ 第427便: 写真だけ取り込む（★ 出勤・年齢サイズ・作成には触らない）
    if (photoOnly) {
      await takePhotos(therapistId, c.html, c.castId, cast.name.trim());
      continue;
    }

    // ★★ 第406便: 最初の1回は別の道（入力済みの日は残す・非公開には出勤を入れない・年齢サイズは空だけ埋める）
    if (firstImport) {
      if (cast.schedule.length > 0) {
        const { data: ex, error: exReadErr } = await supabase
          .from('therapist_schedules')
          .select('schedule_date, imported_at')
          .eq('therapist_id', therapistId)
          .in('schedule_date', cast.schedule.map((d) => d.date));
        // ★★ 第2212便（2026-12-31）: 既存の出勤を読めなかった人は、この回は出勤を書かない。
        //   これまでは読めないと「まだ何も入っていない」と扱い、お店が入れた日まで駅ちかの内容で上書きするおそれがあった。
        if (exReadErr || !ex) console.error('[ingest] 最初の1回: 既存の出勤を読めなかったので、この人の出勤は書かない', therapistId, exReadErr?.message);
        const cur = current.get(therapistId);
        const picked = (exReadErr || !ex) ? { rows: [], kept: 0 } : pickFirstImportSchedule({
          incoming: cast.schedule.map((d) => ({ date: d.date, status: d.status === 'work' ? 'work' : 'off', start: d.start ?? null, end: d.end ?? null })),
          existing: (ex ?? []).map((e) => ({ date: String(e.schedule_date), importedAt: (e.imported_at as string | null) ?? null })),
          therapistActive: cur?.isActive !== false,
        });
        schedulesKept += picked.kept;
        if (picked.rows.length > 0) {
          const rows = picked.rows.map((d) => ({
            therapist_id: therapistId, schedule_date: d.date, is_active: d.isActive,
            start_time: d.start, end_time: d.end, imported_at: importedAt,
          }));
          const { error } = await supabase.from('therapist_schedules').upsert(rows, { onConflict: 'therapist_id,schedule_date' });
          if (!error) { schedulesUpserted += rows.length; pageChanged = true; }
        }
      }
      if (!isNew) {
        const cur = current.get(therapistId) ?? { age: null, bodyType: null, isActive: true };
        const patch = fillEmptyProfile(cur, { age: cast.age ?? null, bodyType: cast.bodyType ?? null });
        if (Object.keys(patch).length > 0) {
          const { error } = await supabase.from('therapists').update(patch).eq('id', therapistId);
          if (!error) { profilesUpdated++; pageChanged = true; }
        }
      }
      // ★★ 第427便: 最初の1回でも写真を取り込む（★ コネックエフの写真が0枚の人だけ）
      await takePhotos(therapistId, c.html, c.castId, cast.name.trim());
      continue;
    }

    // 4a. 出勤（設定ON かつ 出勤/休みの行があるときだけ）
    if (source.import_schedule && cast.schedule.length > 0) {
      // ★ 第1895便: 書く前に今の行を読み、中身（出勤か・開始・終了）が1日でも違えば「変わった」にする
      if (!pageChanged) {
        const { data: ex, error: exErr } = await supabase
          .from('therapist_schedules')
          .select('schedule_date, is_active, start_time, end_time')
          .eq('therapist_id', therapistId)
          .in('schedule_date', cast.schedule.map((d) => d.date));
        if (exErr) pageChanged = true;   // ★ 読めなければ安全側（作り直す）
        else {
          const have = new Map((ex ?? []).map((e) => [String(e.schedule_date), e]));
          for (const d of cast.schedule) {
            const e = have.get(d.date);
            const work = d.status === 'work';
            if (!e) { pageChanged = true; break; }
            if ((e.is_active !== false) !== work) { pageChanged = true; break; }
            if (work && (hm(e.start_time) !== hm(d.start) || hm(e.end_time) !== hm(d.end))) { pageChanged = true; break; }
          }
        }
      }
      const rows = cast.schedule.map((d) => ({
        therapist_id: therapistId,
        schedule_date: d.date,
        is_active: d.status === 'work',
        start_time: d.status === 'work' ? d.start : null,
        end_time: d.status === 'work' ? d.end : null,
        imported_at: importedAt,
      }));
      const { error } = await supabase
        .from('therapist_schedules')
        .upsert(rows, { onConflict: 'therapist_id,schedule_date' });
      if (!error) schedulesUpserted += rows.length;
    }

    // 4b. 年齢・サイズ（設定ON かつ 取れた値だけ）
    if (source.import_profile) {
      const patch: Record<string, string> = {};
      // ★ 第1895便: 今と同じ値は書かない（★ 書かなければ作り直しも要らない）
      const cur = current.get(therapistId);
      if (cast.age && String(cast.age) !== (cur?.age ?? null)) patch.age = cast.age;
      if (cast.bodyType && cast.bodyType !== (cur?.bodyType ?? null)) patch.body_type = cast.bodyType;
      if (Object.keys(patch).length > 0) {
        const { error } = await supabase.from('therapists').update(patch).eq('id', therapistId);
        if (!error) { profilesUpdated++; pageChanged = true; }
      }
    }

    // ★★ 第777便: 写真は最後にまとめて（上のコメント）
    readPhotoQueue.push({ therapistId, html: c.html, castId: c.castId, name: cast.name.trim() });
  }

  // ★★ 第777便: フクエスリンクの周の写真（★ 写真が0枚の子だけ・時間の上限は最初の1回と同じ）
  // ★★ 第1101便（2026-10-02・カッキーさん）: この周では、駅ちか側の写真が変わった人は取り込み直し、0枚になった人は消す。
  //   ★ フクエスの写真が【すべて駅ちかから取り込んだもの】の人だけ（店舗様が入れた写真が1枚でもあれば触らない）。
  //   ★ 決めごとは src/lib/ekichikaCastPhotos.ts（planCastPhotoFollow）。★ 最初の1回・写真だけ取り込む の道は今までどおり（0枚の人だけ）。
  //   ★★ 安全弁: 「0枚になった」が多すぎる回は、誰も消さない（★ 駅ちかのページの作りが変わって写真を抜けなくなった疑い）。
  let allowClear = true;
  if (readPhotoQueue.length > 0) {
    const { data: curRows } = await supabase
      .from('therapists')
      .select('id, profile_images, profile_image_url')
      .in('id', readPhotoQueue.map((q) => q.therapistId));
    const curOf = new Map<number, { profile_images: unknown; profile_image_url: unknown }>();
    for (const r of curRows ?? []) curOf.set(Number(r.id), r);
    let imported = 0;
    let clears = 0;
    for (const q of readPhotoQueue) {
      const cur = curOf.get(q.therapistId);
      if (!cur || !q.castId) continue;
      const plan = planCastPhotoFollow(
        { profileImages: cur.profile_images, profileImageUrl: cur.profile_image_url },
        extractCastPhotos(q.html, q.castId ?? null),
        q.therapistId,
      );
      if (plan.action === 'clear') { imported++; clears++; }
      else if (plan.action === 'refresh' || (plan.action === 'none' && plan.reason === 'unchanged')) imported++;
    }
    allowClear = allowCastPhotoClear({ imported, clears });
    if (!allowClear) photoNotes.push(`駅ちかの写真が0枚に見える人が多すぎる（${clears}/${imported}人）ので、この回は写真を消しませんでした`);
  }
  // ★ castId が分からない人は追いかけない（★ extractCastPhotos が「ページで一番多い子」を本人とみなすので、ほかの子の写真で入れ替える危険がある）
  for (const q of readPhotoQueue) await takePhotos(q.therapistId, q.html, q.castId, q.name, { follow: !!q.castId, allowClear });

  // ★★★ 第153便: 日付がずれていたら、静かに済ませない。
  //   ★ 正常なら1件も出ない。★ 出たら「こちらの今日」の決め方（import.sh の TODAY）を疑う。
  if (dateNotes.length > 0) {
    console.warn('[ingest] 駅ちかの表と日付がずれていました（駅ちかに合わせました）:', dateNotes.slice(0, 5).join(' / '));
  }

  // 5. 公開ページを即時無効化（cron には cookie が無いので /api/revalidate は使わず直接呼ぶ）
  //   ★ 第1895便: 変わったときだけ（写真を入れた／消したも「変わった」）
  if (photoSaved > 0 || photoCleared > 0) pageChanged = true;
  if (pageChanged) {
    revalidatePath('/salon/[id]', 'layout');
    revalidatePath('/hp/[slug]', 'layout');
    revalidatePath('/therapist/[id]', 'layout');
    revalidatePath('/area/[slug]', 'page');
    revalidatePath('/');
  }

  // 6. 実行ログ確定＋設定側にも最終結果を反映
  const finishedAt = new Date().toISOString();
  if (runId) {
    await supabase.from('salon_import_runs').update({
      status: 'ok',
      finished_at: finishedAt,
      matched,
      unmatched,
      schedules_upserted: schedulesUpserted,
      profiles_updated: profilesUpdated,
      created: createdNames.length,
      created_names: createdNames,
    }).eq('id', runId);
  }
  // ★ 第406便: 最初の1回は last_run_at を動かさない（★ ふだんの周の間隔判定・見張りに混ぜない）
  if (photoNotes.length > 0) console.warn('[ingest] 写真の取り込みで気になったこと:', photoNotes.slice(0, 5).join(' / '));
  if (!firstImport && !photoOnly) await supabase.from('salon_import_sources').update({
    last_run_at: finishedAt,
    last_status: 'ok',
    last_error: null,
    updated_at: finishedAt,
  }).eq('id', sourceId);

  return NextResponse.json({
    regenerated: pageChanged,   // ★ 第1895便: 公開ページを作り直したか
    ok: true,
    fetched: casts.length,
    matched,
    unmatched,
    dateNotes,
    schedulesUpserted,
    profilesUpdated,
    castIdFilled,
    firstImport,
    photoOnly,
    photoPeople,
    photoSaved,
    photoRefreshed,
    photoCleared,
    photoNotes: photoNotes.slice(0, 30),
    schedulesKept,
    created: createdNames.length,
    createdNames,
  }, {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
