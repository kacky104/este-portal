'use server';

import { headers } from 'next/headers';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID, MODERATOR_UUIDS } from '@/app/lib/admin';
import { sendCastPasswordChangedMail } from '@/app/lib/castPasswordMail';
import { staffMayOperate } from '@/app/lib/opsStaff';
import { createHash, randomBytes } from 'crypto';
import { isConecfHost } from '@/lib/conecfHost';
import { isCastIdEmail, makeCastTempPassword } from '@/lib/castLoginId';
import { canSendXOpenRequest, isXOpenRequestTableMissing, type XOpenRequestState } from '@/lib/xOpenRequest';

// キャスト（セラピスト本人）招待・本人化のサーバー専用処理。
// - オーナー操作（招待/再送/紐付け解除）は assertOwner で「その salon のオーナー本人 or 管理者」を検証。
// - therapists.user_id / invited_email の更新と auth.admin.inviteUserByEmail は service_role でのみ実行。
//   service_role キーは Server Action 内に閉じ込め、クライアントへ絶対に露出しない。
// - 本人化（claimCastTherapist）はログイン中の本人が自分のメール一致レコードにのみ紐付け可能。

// 招待リンクの着地先：/auth/callback でセッション確立 → /cast/welcome でパスワード設定＆本人化。
const INVITE_NEXT = '/cast/welcome';

type ActionResult = { ok: true; email?: string; warning?: string } | { ok: false; error: string };
type ClaimResult =
  | { ok: true; therapistName: string | null }
  | { ok: false; error: string; code?: 'no_session' | 'not_found' };

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

// 招待メールの戻り先オリジン。本番（プロキシ配下）は x-forwarded-host を優先、ローカルは host。
async function getOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  // ★ 第887便: コネックエフ（conecf.com）から招待したときも、戻り先はフクエス（/cast はフクエスにしか無い）。
  //   ★ conecf.com/cast/welcome は /conecf/cast/welcome に振り分けられて開けなかった（第868便からの見落とし）
  if (isConecfHost(host)) return 'https://fukues.com';
  const proto = h.get('x-forwarded-proto') ?? (process.env.NODE_ENV === 'development' ? 'http' : 'https');
  return host ? `${proto}://${host}` : 'https://fukues.com';
}

type Svc = ReturnType<typeof createServiceClient>;
type OwnerOk = { userId: string };
type OwnerErr = { error: string };

// ログインユーザーがその salon の owner（または管理者UID）かをサーバー側で検証。
async function assertOwner(salonId: number): Promise<OwnerOk | OwnerErr> {
  if (!Number.isFinite(salonId)) return { error: '対象店舗が不正です' };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'ログインが必要です' };

  const { data: salon, error } = await supabase
    .from('salons')
    .select('owner_id')
    .eq('id', salonId)
    .maybeSingle();
  if (error || !salon) return { error: '店舗が見つかりません' };

  const ownerId = (salon.owner_id as string | null) ?? null;
  if (ownerId !== user.id && user.id !== ADMIN_UUID && !(await staffMayOperate(user.id, salonId, ['conecf', 'mypage']))) {
    return { error: 'この店舗の操作権限がありません' };
  }
  return { userId: user.id };
}

// 指定セラピストが指定 salon に属するか service_role で検証して行を返す。
async function getTherapistInSalon(svc: Svc, therapistId: string, salonId: number) {
  const { data } = await svc
    .from('therapists')
    .select('id, name, salon_id, user_id, invited_email')
    .eq('id', therapistId)
    .maybeSingle();
  if (!data || Number(data.salon_id) !== Number(salonId)) return null;
  return data as { id: string; name: string | null; salon_id: number; user_id: string | null; invited_email: string | null };
}

// inviteUserByEmail を実行。既存ユーザー（Auth登録済み）は招待を送れないため warning で返す。
async function sendInvite(svc: Svc, email: string): Promise<ActionResult> {
  // ★ 第2079便: ID で登録したアカウント（届かないアドレス）には招待メールを送らない
  if (isCastIdEmail(email)) return { ok: false, error: 'このアカウントはIDで登録されています（メールは届きません）。' };
  const origin = await getOrigin();
  const redirectTo = `${origin}/auth/callback?next=${encodeURIComponent(INVITE_NEXT)}`;
  const { error } = await svc.auth.admin.inviteUserByEmail(email, { redirectTo });
  if (error) {
    const m = (error.message ?? '').toLowerCase();
    const code = (error as { code?: string }).code;
    if (code === 'email_exists' || m.includes('already been registered') || m.includes('already registered')) {
      return {
        ok: true,
        email,
        warning: 'このメールアドレスは既にアカウント登録済みのため、招待メールは送信されませんでした。本人に /cast/login からログインしてもらってください。',
      };
    }
    return { ok: false, error: `招待メールの送信に失敗しました: ${error.message}` };
  }
  return { ok: true, email };
}

// admin API でメールアドレス一致の Auth ユーザー id を特定する。
// supabase-js には getUserByEmail が無いため listUsers をページングし、メール完全一致（小文字比較）で探す。
// 見つからなければ null（既に削除済み等）。一致しないユーザーは絶対に返さない＝誤削除防止。
async function findAuthUserIdByEmail(svc: Svc, email: string): Promise<string | null> {
  const target = email.trim().toLowerCase();
  if (!target) return null;
  const perPage = 1000;
  // 安全のため最大ページ数を制限（perPage=1000 × 50 = 5万ユーザーまで）。
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage });
    if (error) return null;
    const users = data?.users ?? [];
    const found = users.find(u => (u.email ?? '').trim().toLowerCase() === target);
    if (found) return found.id;
    if (users.length < perPage) break; // 最終ページ
  }
  return null;
}

/** 招待する：invited_email を保存し、招待メールを送信。 */
export async function inviteCast(input: { therapistId: string; salonId: number; email: string }): Promise<ActionResult> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };

  const email = input.email.trim().toLowerCase();
  if (!isValidEmail(email) || isCastIdEmail(email)) return { ok: false, error: 'メールアドレスの形式が正しくありません' };

  const svc = createServiceClient();
  const t = await getTherapistInSalon(svc, input.therapistId, input.salonId);
  if (!t) return { ok: false, error: 'セラピストが見つかりません' };
  if (t.user_id) return { ok: false, error: 'このセラピストは既に本人ログイン済みです' };

  // 同一メールの重複招待ガード：このメールが【自分以外の】セラピスト行で
  // 既に使われていないか確認する（招待中でも本人ログイン済みでもブロック）。
  // 自分自身(input.therapistId)の行は除外＝同じ行への再招待・上書きは許可。
  // ※以前は .or(`...invited_email.ilike.${email}`) だったが、(a) ilike はメールに普通に
  //   含まれる `_` が任意1文字ワイルドカードになる、(b) .or() へのメール文字列の直接補間は
  //   `,` を含むローカル部で条件を注入できる、の2点が不健全だった（2026-07-12修正）。
  //   invited_email は inviteCast で必ず lowercase 保存されるため .eq で厳密一致できる。
  const { data: dupRows, error: dupErr } = await svc
    .from('therapists')
    .select('id')
    .eq('invited_email', email)
    .neq('id', input.therapistId)
    .limit(1);

  if (dupErr) {
    return { ok: false, error: `重複確認に失敗しました: ${dupErr.message}` };
  }

  if (dupRows && dupRows.length > 0) {
    return {
      ok: false,
      error: 'このメールアドレスは既に別のセラピストに使われています。別のメールアドレスを指定してください。',
    };
  }

  const { error: upErr } = await svc.from('therapists').update({ invited_email: email }).eq('id', input.therapistId);
  if (upErr) return { ok: false, error: `招待先の保存に失敗しました: ${upErr.message}` };

  return sendInvite(svc, email);
}

/** 招待を再送：既存の invited_email に対して招待メールを再送。 */
export async function resendCastInvite(input: { therapistId: string; salonId: number }): Promise<ActionResult> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };

  const svc = createServiceClient();
  const t = await getTherapistInSalon(svc, input.therapistId, input.salonId);
  if (!t) return { ok: false, error: 'セラピストが見つかりません' };
  if (t.user_id) return { ok: false, error: '既に本人ログイン済みです' };

  const email = (t.invited_email ?? '').trim();
  if (!email) return { ok: false, error: '招待先メールアドレスがありません。先に招待してください' };

  return sendInvite(svc, email);
}

/**
 * 招待を取り消す：「招待中・本人未ログイン（invited_email あり かつ user_id=null）」のセラピストのみ対象。
 *
 * - invited_email 一致の Auth ユーザー（パスワード未設定のまま残る招待ユーザー）を admin API で削除し、
 *   同じメールでの再招待時に「既に登録済み」エラーが出ないようにする。
 * - therapists.invited_email を null に戻し、/mypage 表示を「未招待」へ。
 * - 本人ログイン済み（user_id あり）のセラピストには使えない（失効は unlinkCast を使う）。Auth 誤削除防止。
 * - 順序：Auth ユーザー削除 → invited_email クリア。Auth が見つからない/削除失敗でも握って、
 *   invited_email クリアは必ず完了させる（中途半端な「招待中だがユーザー消失」状態を残さない）。
 */
export async function cancelCastInvite(input: { therapistId: string; salonId: number }): Promise<ActionResult> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };

  const svc = createServiceClient();
  const t = await getTherapistInSalon(svc, input.therapistId, input.salonId);
  if (!t) return { ok: false, error: 'セラピストが見つかりません' };
  // 対象の厳密限定：本人ログイン済みは取り消し不可（Auth削除を絶対にさせない）。
  if (t.user_id) return { ok: false, error: '本人ログイン済みのため取り消せません。失効する場合は「紐付け解除」を使用してください' };
  const email = (t.invited_email ?? '').trim();
  if (!email) return { ok: false, error: '招待先メールアドレスがありません（既に未招待です）' };

  // 1) invited_email 一致の Auth ユーザーを削除（見つからない・失敗しても握って続行）。
  let warning: string | undefined;
  try {
    const uid = await findAuthUserIdByEmail(svc, email);
    if (uid) {
      // fukuX(x_profiles) がこの auth ユーザーを使っているか確認。
      // 使っていれば auth.users を消すと ON DELETE CASCADE で fukuX プロフィールが
      // 道連れに消えるため、削除をスキップして invited_email クリアのみに留める。
      const { count: xCount, error: xErr } = await svc
        .from('x_profiles')
        .select('auth_user_id', { count: 'exact', head: true })
        .eq('auth_user_id', uid);

      if (xErr) {
        // 確認に失敗したら安全側に倒して削除しない（消すより残す方が安全）。
        warning =
          '招待は取り消しましたが、安全確認のためAuthユーザーは削除しませんでした。';
      } else if ((xCount ?? 0) > 0) {
        // fukuX 利用者：絶対に消さない。
        warning =
          'このメールアドレスはfukuXアカウントと共有のため、Authユーザーは削除しませんでした（招待のみ取り消し）。';
      } else {
        // 純粋な招待捨てユーザー：従来通り削除。
        const { error: delErr } = await svc.auth.admin.deleteUser(uid);
        if (delErr) {
          warning = `招待は取り消しましたが、Authユーザーの削除に失敗しました: ${delErr.message}`;
        }
      }
    }
    // uid が無い場合は既に削除済み等。invited_email クリアへ進む。
  } catch {
    warning = '招待は取り消しましたが、Auth処理中にエラーが発生しました。';
  }

  // 2) therapists.invited_email を null に戻す（中途半端な状態を残さない）。
  const { error: upErr } = await svc.from('therapists').update({ invited_email: null }).eq('id', input.therapistId);
  if (upErr) return { ok: false, error: `招待の取り消しに失敗しました: ${upErr.message}` };

  return { ok: true, email, warning };
}

/**
 * 紐付け解除：therapists.user_id を null に戻し、invited_email もクリアする（Authユーザーは削除しない）。
 *
 * invited_email も消すのが重要：claimCastTherapist は「invited_email 一致 かつ user_id=null」の
 * レコードに自動で本人化（user_id 再セット）する。invited_email を残すと、解除されたアカウントが
 * /cast/login で再ログインした瞬間に自動で紐付け直され、/cast に入れてしまう（セキュリティホール）。
 * 解除＝完全失効とし、再び入れるにはオーナーが明示的に再招待する運用にする。
 * （DB列を増やさずに「初回ログイン待ちの招待者」と「解除済み元キャスト」を区別する唯一の方法）
 */
export async function unlinkCast(input: { therapistId: string; salonId: number }): Promise<ActionResult> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };

  const svc = createServiceClient();
  const t = await getTherapistInSalon(svc, input.therapistId, input.salonId);
  if (!t) return { ok: false, error: 'セラピストが見つかりません' };

  const { error } = await svc
    .from('therapists')
    .update({ user_id: null, invited_email: null })
    .eq('id', input.therapistId);
  if (error) return { ok: false, error: `紐付け解除に失敗しました: ${error.message}` };
  return { ok: true };
}

/**
 * 本人化：ログイン中ユーザーのメールと invited_email が一致し かつ user_id=null の
 * therapists レコードに、本人の user_id を紐付ける。冪等（既に本人化済みなら ok）。
 */
export async function claimCastTherapist(): Promise<ClaimResult> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが必要です', code: 'no_session' };

  const email = (user.email ?? '').trim().toLowerCase();
  if (!email) return { ok: false, error: 'メールアドレスが取得できません' };

  const svc = createServiceClient();

  // 既にこのユーザーへ紐付くレコードがあれば冪等にOK。
  const { data: existing } = await svc
    .from('therapists')
    .select('id, name')
    .eq('user_id', user.id)
    .maybeSingle();
  if (existing) return { ok: true, therapistName: (existing.name as string | null) ?? null };

  // invited_email 一致 かつ 未紐付け のレコードを探す。
  // ※以前は .ilike だったが、`_` が任意1文字ワイルドカードになり
  //   jane_doe@… のユーザーが janeXdoe@… 宛招待の行を誤って本人化できた（2026-07-12修正）。
  //   invited_email は inviteCast で必ず lowercase 保存・email も lowercase 済みのため .eq で厳密一致。
  const { data: match } = await svc
    .from('therapists')
    .select('id, name')
    .eq('invited_email', email)
    .is('user_id', null)
    .maybeSingle();
  if (!match) {
    return {
      ok: false,
      code: 'not_found',
      error: 'この招待に対応するセラピストが見つかりません。オーナーに招待先メールアドレスをご確認ください。',
    };
  }

  // user_id をセット（user_id=null 条件付きで競合を防止。UNIQUE制約が二重紐付けを最終的に防ぐ）。
  const { error: upErr } = await svc
    .from('therapists')
    .update({ user_id: user.id })
    .eq('id', match.id)
    .is('user_id', null);
  if (upErr) return { ok: false, error: `本人化に失敗しました: ${upErr.message}` };

  return { ok: true, therapistName: (match.name as string | null) ?? null };
}

/**
 * ★ 第868便: 本人ログイン（/cast）の連携状態を読む（コネックエフのセラピスト編集「基本情報」用）。
 * - オーナー（または管理者）だけ。読むだけ（★ DB・Auth には書かない）。
 * - status: 'linked'＝本人ログイン済み／'invited'＝招待中（本人のログイン待ち）／'none'＝未招待。
 */
export async function getCastLinkStatus(input: { therapistId: string; salonId: number }): Promise<
  | { ok: true; status: 'linked' | 'invited' | 'none'; email: string | null }
  | { ok: false; error: string }
> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };

  const svc = createServiceClient();
  const t = await getTherapistInSalon(svc, input.therapistId, input.salonId);
  if (!t) return { ok: false, error: 'セラピストが見つかりません' };

  const email = (t.invited_email ?? '').trim() || null;
  if (t.user_id) return { ok: true, status: 'linked', email };
  if (email) return { ok: true, status: 'invited', email };
  return { ok: true, status: 'none', email: null };
}

/**
 * ★ 第873便: 店のセラピストのうち、セラピストページ（/cast）と連携済み（user_id あり）の id を返す。
 * - 写メ日記転送ページの「連携」列（〇／✕）用。オーナー（または管理者）だけ。読むだけ。
 */
export async function getSalonCastLinks(input: { salonId: number }): Promise<
  { ok: true; linkedIds: string[]; invitedIds: string[] } | { ok: false; error: string }
> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };
  const svc = createServiceClient();
  // ★ 第884便: 招待中（invited_email あり・user_id なし）も返す（ホームの連携率で「招待中」と出すため）。★ メールそのものは返さない
  const { data, error } = await svc
    .from('therapists')
    .select('id, user_id, invited_email')
    .eq('salon_id', input.salonId);
  if (error) return { ok: false, error: error.message };
  const rows = (data ?? []) as Array<{ id: number | string; user_id: string | null; invited_email: string | null }>;
  return {
    ok: true,
    linkedIds: rows.filter((r) => r.user_id).map((r) => String(r.id)),
    invitedIds: rows.filter((r) => !r.user_id && (r.invited_email ?? '').trim()).map((r) => String(r.id)),
  };
}

/**
 * ★ 第885便: 連携率ブロック（コネックエフのホーム・フクエスのマイページ）用の名簿。
 * - その店のセラピスト全員（公開・非公開とも）と、連携の状態（linked／invited／none）。★ メールは返さない。
 * - オーナー（または管理者）だけ。読むだけ。
 */
export async function getSalonCastLinkRoster(input: { salonId: number }): Promise<
  | { ok: true; rows: Array<{ id: string; name: string; imageUrl: string | null; isActive: boolean; status: 'linked' | 'invited' | 'none' }> }
  | { ok: false; error: string }
> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };
  const svc = createServiceClient();
  const { data, error } = await svc
    .from('therapists')
    .select('id, name, profile_image_url, profile_images, is_active, user_id, invited_email')
    .eq('salon_id', input.salonId);
  if (error) return { ok: false, error: error.message };
  const rows = (data ?? []).map((t) => {
    const imgs = Array.isArray(t.profile_images) ? (t.profile_images as unknown[]).filter((x): x is string => typeof x === 'string' && x !== '') : [];
    const status: 'linked' | 'invited' | 'none' = t.user_id ? 'linked' : ((t.invited_email as string | null) ?? '').trim() ? 'invited' : 'none';
    return {
      id: String(t.id),
      name: (t.name as string | null) ?? '',
      imageUrl: imgs[0] ?? ((t.profile_image_url as string | null) || null),
      isActive: t.is_active !== false,
      status,
    };
  });
  rows.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  return { ok: true, rows };
}


// ─────────────────────────────────────────────────────────────
// ★ 第887便（カッキーさん）: 「リンク・QRで招待」。
//   オーナーがセラピスト1人ごとに招待リンクを作る → 本人がリンクを開いて自分のメールを入れる
//   → 今までと同じ招待メール（sendInvite）→ パスワードを決めると連携（claimCastTherapist・変えていない）。
// ★ リンクの文字列は保存しない（sha256 だけ）。★ 1回だけ。★ 「リンクを作り直す」を押したときだけ前のリンクを無効にする。
// ★★ 第1780便（カッキーさん・2026-11-08）: オイルクエスト様で「招待URLを送っても入れない」子が続いた。
//   ① 24時間で切れていた（夜中にまとめて作って送り、翌日に開いた子が多い）→ 有効期限を【7日】に。
//   ② 送ったあとに同じ子の「QR」を押すと、送ったリンクが無効になっていた → QR を開いただけでは前のリンクを消さない（revokeOld のときだけ）。
// ★ 表 cast_invite_links は service role だけが読み書き（supabase/migrations/20260926_cast_invite_links.sql）。
// ─────────────────────────────────────────────────────────────

const INVITE_LINK_HOURS = 24 * 7; // ★ 第1780便: 24時間 → 7日

function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function isTokenShape(token: string): boolean {
  return /^[A-Za-z0-9_-]{32,128}$/.test(token);
}

/** 招待リンクを作る（前のリンクは無効にする）。オーナー（または管理者）だけ。 */
export async function createCastInviteLink(input: { therapistId: string; salonId: number; /** ★ 第1780便: 「リンクを作り直す」のときだけ true（前のリンクを無効にする） */ revokeOld?: boolean }): Promise<
  { ok: true; url: string; expiresAt: string } | { ok: false; error: string }
> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };

  const svc = createServiceClient();
  const t = await getTherapistInSalon(svc, input.therapistId, input.salonId);
  if (!t) return { ok: false, error: 'セラピストが見つかりません' };
  if (t.user_id) return { ok: false, error: 'このセラピストは既に連携済みです' };

  const now = new Date();
  // 前のリンク（まだ使っていない・取り消していない）を無効に。★ 第1780便: 「作り直す」を押したときだけ
  if (input.revokeOld) {
    const { error: rvErr } = await svc
      .from('cast_invite_links')
      .update({ revoked_at: now.toISOString() })
      .eq('therapist_id', t.id)
      .is('used_at', null)
      .is('revoked_at', null);
    if (rvErr) return { ok: false, error: `招待リンクを作れませんでした: ${rvErr.message}` };
  }

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + INVITE_LINK_HOURS * 60 * 60 * 1000).toISOString();
  const { error: insErr } = await svc.from('cast_invite_links').insert({
    therapist_id: t.id,
    salon_id: input.salonId,
    token_hash: hashToken(token),
    expires_at: expiresAt,
    created_by: auth.userId,
  });
  if (insErr) return { ok: false, error: `招待リンクを作れませんでした: ${insErr.message}` };

  const origin = await getOrigin();
  return { ok: true, url: `${origin}/cast/join/${token}`, expiresAt };
}

type LinkRow = { id: number; therapist_id: number; salon_id: number; expires_at: string; used_at: string | null; revoked_at: string | null };
type LinkCheck =
  | { ok: true; link: LinkRow; therapistName: string; salonName: string }
  | { ok: false; code: 'invalid' | 'expired' | 'used' | 'linked'; error: string };

async function checkLink(svc: Svc, token: string): Promise<LinkCheck> {
  const bad = { ok: false as const, code: 'invalid' as const, error: 'この招待リンクは使えません。お店に新しいリンクをもらってください。' };
  if (!isTokenShape(token)) return bad;
  const { data } = await svc
    .from('cast_invite_links')
    .select('id, therapist_id, salon_id, expires_at, used_at, revoked_at')
    .eq('token_hash', hashToken(token))
    .maybeSingle();
  const link = data as LinkRow | null;
  if (!link || link.revoked_at) return bad;
  if (link.used_at) return { ok: false, code: 'used', error: 'この招待リンクはもう使われています。届いた招待メールを確認するか、お店に新しいリンクをもらってください。' };
  if (new Date(link.expires_at).getTime() <= Date.now()) {
    return { ok: false, code: 'expired', error: 'この招待リンクは期限（7日）が切れています。お店に新しいリンクをもらってください。' };
  }
  const { data: t } = await svc.from('therapists').select('id, name, salon_id, user_id').eq('id', link.therapist_id).maybeSingle();
  if (!t || Number(t.salon_id) !== Number(link.salon_id)) return bad;
  if (t.user_id) return { ok: false, code: 'linked', error: 'このセラピストは既に連携済みです。セラピストページにログインしてください。' };
  const { data: salon } = await svc.from('salons').select('name').eq('id', link.salon_id).maybeSingle();
  return { ok: true, link, therapistName: (t.name as string | null) ?? '', salonName: (salon?.name as string | null) ?? '' };
}

/** 招待リンクの中身（/cast/join/[token] の表示用）。★ 誰でも呼べる（リンクを持っている人＝本人） */
export async function getCastInviteLinkInfo(input: { token: string }): Promise<
  { ok: true; therapistName: string; salonName: string } | { ok: false; code: string; error: string }
> {
  const svc = createServiceClient();
  const c = await checkLink(svc, String(input.token ?? ''));
  if (!c.ok) return c;
  return { ok: true, therapistName: c.therapistName, salonName: c.salonName };
}

/** 本人がメールを入れる → 招待メールを送る。★ リンクはここで使用済みになる（送れなかったら戻す） */
export async function acceptCastInviteLink(input: { token: string; email: string }): Promise<ActionResult> {
  const svc = createServiceClient();
  const c = await checkLink(svc, String(input.token ?? ''));
  if (!c.ok) return { ok: false, error: c.error };

  const email = String(input.email ?? '').trim().toLowerCase();
  if (!isValidEmail(email) || isCastIdEmail(email)) return { ok: false, error: 'メールアドレスの形式が正しくありません' };

  // ★ 同じメールが別のセラピストに使われていないか（inviteCast と同じ確かめ方）
  const { data: dupRows, error: dupErr } = await svc
    .from('therapists')
    .select('id')
    .eq('invited_email', email)
    .neq('id', c.link.therapist_id)
    .limit(1);
  if (dupErr) return { ok: false, error: `確認に失敗しました: ${dupErr.message}` };
  if (dupRows && dupRows.length > 0) {
    return { ok: false, error: 'このメールアドレスは既に別のセラピストに使われています。別のメールアドレスを入れてください。' };
  }

  // ★ 使用済みにする（★ used_at が空のときだけ＝同時に2回押されても1回だけ通る）
  const usedAt = new Date().toISOString();
  const { data: claimed, error: useErr } = await svc
    .from('cast_invite_links')
    .update({ used_at: usedAt })
    .eq('id', c.link.id)
    .is('used_at', null)
    .is('revoked_at', null)
    .select('id');
  if (useErr) return { ok: false, error: `受け付けできませんでした: ${useErr.message}` };
  if (!claimed || claimed.length === 0) return { ok: false, error: 'この招待リンクはもう使われています。' };

  const undo = async () => { await svc.from('cast_invite_links').update({ used_at: null }).eq('id', c.link.id); };

  const { error: upErr } = await svc
    .from('therapists')
    .update({ invited_email: email })
    .eq('id', c.link.therapist_id)
    .is('user_id', null);
  if (upErr) { await undo(); return { ok: false, error: `受け付けできませんでした: ${upErr.message}` }; }

  const sent = await sendInvite(svc, email);
  if (!sent.ok) await undo();
  return sent;
}

// ★★★ 第962便（2026-09-29・カッキーさん）: 招待後のパスワード設定を【サーバー側】で行う。
// ★ 起きたこと: セラピストさん（レミさん）が /cast/welcome で「パスワードの設定に失敗しました」になり、何度押しても通らなかった。
//   Supabase の Auth ログには招待の /verify（13:37）までは残っていたが、パスワード保存（PUT /user）が1件も無かった
//   ＝ ブラウザ側の supabase-js が「セッションが無い」で【送る前に】止めていた（メールアプリ内ブラウザ等でセッションが読めない）。
//   ★ 一方で本人化（claimCastTherapist・サーバー）は同じ画面で成功していた＝サーバーはクッキーでログイン状態を読めていた。
// ★ だからパスワードも、サーバーでログイン中の本人を確かめてから service_role で本人の分だけ変える。
// ★ 本人以外のパスワードは変えられない（user.id はサーバーで getUser したものだけを使う・引数に取らない）。
export type SetCastPasswordResult =
  | { ok: true }
  | { ok: false; code: 'no_session' | 'weak' | 'failed'; error: string };

export async function setCastPassword(password: string): Promise<SetCastPasswordResult> {
  const { validatePassword, PASSWORD_ERROR } = await import('@/lib/password');
  if (typeof password !== 'string' || validatePassword(password)) {
    return { ok: false, code: 'weak', error: PASSWORD_ERROR };
  }
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return {
      ok: false,
      code: 'no_session',
      error: 'ログイン状態が切れています。届いたメールのリンクを、Safari や Chrome でもう一度開いてください。',
    };
  }
  const svc = createServiceClient();
  const { error } = await svc.auth.admin.updateUserById(user.id, { password });
  if (error) {
    const code = (error as { code?: string }).code ?? '';
    console.error('[cast] パスワードを設定できなかった', user.id, code, error.message);
    if (code === 'weak_password') return { ok: false, code: 'weak', error: PASSWORD_ERROR };
    return {
      ok: false,
      code: 'failed',
      error: 'パスワードを設定できませんでした。下の「パスワードを忘れた方」から、メールで設定してください。',
    };
  }
  return { ok: true };
}


// ★ 第2086便（カッキーさん）: 「IDで登録」（第2079便）はやめた。登録はメールアドレスだけ（acceptCastInviteLink）。
//   ★ 下の「パスワードを決め直す」と表示は、IDで作られたアカウントが残っていたとき用に残す。

// ★ 第2079便: お店が新しいパスワードを作る。★ 第2200便（アロマメイ様・オイルクエスト様）で、メールで登録した方にも広げた。
// ★ 今のパスワードは誰にも読めない（元に戻せない形で保存されている）。新しいパスワードはここで作って1回だけ返す（★ どこにも保存しない）。
// ★★ お店のオーナー・運営・運営スタッフのアカウントには使えない（パスワードを知った人が、その管理画面にまで入れてしまうため）。
//   ★ 確かめられなかったとき（読み込みの失敗）も作らない。
// ★ メールの方には、変わったことをご本人へ知らせる（パスワードは書かない）。mailed=null は知らせる先が無い（IDの方）。
export async function resetCastIdPassword(input: { therapistId: string; salonId: number }): Promise<
  { ok: true; loginId: string; password: string; mailed: boolean | null } | { ok: false; error: string }
> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };
  const svc = createServiceClient();
  const t = await getTherapistInSalon(svc, input.therapistId, input.salonId);
  if (!t) return { ok: false, error: 'セラピストが見つかりません' };
  if (!t.user_id) return { ok: false, error: 'このセラピストはまだ連携していません' };

  const blocked = 'このアカウントは、お店や運営の管理にも使われているため、ここでは作れません。ご本人がログイン画面の「パスワードを忘れた方」から決め直してください。';
  if (t.user_id === ADMIN_UUID || MODERATOR_UUIDS.includes(t.user_id)) return { ok: false, error: blocked };
  const [own, ops] = await Promise.all([
    svc.from('salons').select('id').eq('owner_id', t.user_id).limit(1),
    // ★ 止めているスタッフも含める（また動かすことがあるため）
    svc.from('ops_staff').select('user_id').eq('user_id', t.user_id).limit(1),
  ]);
  if (own.error || ops.error) {
    console.error('[cast] アカウントを確かめられなかった', own.error?.message, ops.error?.message);
    return { ok: false, error: 'アカウントを確かめられませんでした。少し待って、もう一度お試しください。' };
  }
  if ((own.data ?? []).length > 0 || (ops.data ?? []).length > 0) return { ok: false, error: blocked };

  const { data: u, error: gErr } = await svc.auth.admin.getUserById(t.user_id);
  if (gErr || !u?.user) return { ok: false, error: 'アカウントが見つかりません' };
  const email = u.user.email ?? '';
  if (!email) return { ok: false, error: 'ログインIDが見つかりません' };
  const password = makeCastTempPassword((n) => randomBytes(4).readUInt32BE(0) % n);
  const { error } = await svc.auth.admin.updateUserById(t.user_id, { password });
  if (error) return { ok: false, error: `新しいパスワードを作れませんでした: ${error.message}` };
  // ★ だれがいつ作ったか（パスワードは書かない）
  console.info('[cast] お店が新しいパスワードを作った', { salonId: input.salonId, therapistId: t.id, by: auth.userId });
  if (isCastIdEmail(email)) return { ok: true, loginId: email.slice(0, email.lastIndexOf('@')), password, mailed: null };

  const { data: salon } = await svc.from('salons').select('name').eq('id', input.salonId).maybeSingle();
  const mailed = await sendCastPasswordChangedMail({ to: email, salonName: String(salon?.name ?? '').trim() || 'お店' });
  return { ok: true, loginId: email, password, mailed };
}

/**
 * ★ 第2081便（カッキーさん・コネクト様）: 「セラピストページ登録状況」（駅ちかの女の子マイページ一覧のような画面）用の名簿。
 * - その店のセラピスト全員と、登録の状態・ログインID（IDの方は ID、メールの方はメールアドレス。招待中は送った先）。
 * - ★ パスワードは返さない（保存していない）。オーナー（または管理者）だけ。読むだけ。
 */
export async function getSalonCastAccounts(input: { salonId: number }): Promise<
  | { ok: true; rows: Array<{ id: string; name: string; imageUrl: string | null; isActive: boolean; status: 'linked' | 'invited' | 'none'; loginId: string | null; isIdAccount: boolean; xHandle: string | null; xReq: XOpenRequestState | null }> }
  | { ok: false; error: string }
> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };
  const svc = createServiceClient();
  const { data, error } = await svc
    .from('therapists')
    .select('id, name, profile_image_url, profile_images, is_active, user_id, invited_email')
    .eq('salon_id', input.salonId);
  if (error) return { ok: false, error: error.message };
  // ★ 第2283便（2027-01-01・カッキーさん／アロマメイ様）: フクエックスの ID（@…）も返す。
  //   セラピストページに登録済みの子（user_id あり）について、同じログインのフクエックスのセラピストアカウントを読むだけ。
  //   利用停止（rejected）のアカウントは「開設済み」に数えない。読めなかったときは ID なし（null）で返す＝一覧は今までどおり出る。
  const xByUser = new Map<string, string>();
  const userIds = [...new Set((data ?? []).map((t) => t.user_id as string | null).filter((v): v is string => !!v))];
  for (let i = 0; i < userIds.length; i += 100) {
    const { data: xs, error: xErr } = await svc
      .from('x_profiles')
      .select('auth_user_id, handle, status')
      .in('auth_user_id', userIds.slice(i, i + 100))
      .eq('kind', 'therapist');
    if (xErr) { console.error('[castInvite] フクエックスの ID を読めなかった', xErr.code, xErr.message); break; }
    for (const x of xs ?? []) {
      if (x.status !== 'rejected' && typeof x.handle === 'string' && x.handle) xByUser.set(String(x.auth_user_id), x.handle);
    }
  }
  // ★ 第2284便: 「フクエックス開設のお願い」の状態（お願い中・見送り）。表がまだ無い・読めないときは「お願いなし」として返す。
  const reqByTherapist = new Map<string, XOpenRequestState>();
  {
    const { data: reqs, error: reqErr } = await svc
      .from('x_open_requests')
      .select('therapist_id, status, requested_at, responded_at')
      .eq('salon_id', input.salonId);
    if (reqErr) {
      if (!isXOpenRequestTableMissing(reqErr)) console.error('[castInvite] 開設のお願いを読めなかった', reqErr.code, reqErr.message);
    } else {
      for (const r of reqs ?? []) {
        reqByTherapist.set(String(r.therapist_id), {
          status: r.status === 'declined' ? 'declined' : 'pending',
          requestedAt: String(r.requested_at),
          respondedAt: (r.responded_at as string | null) ?? null,
        });
      }
    }
  }
  const rows = (data ?? []).map((t) => {
    const imgs = Array.isArray(t.profile_images) ? (t.profile_images as unknown[]).filter((x): x is string => typeof x === 'string' && x !== '') : [];
    const email = ((t.invited_email as string | null) ?? '').trim() || null;
    const status: 'linked' | 'invited' | 'none' = t.user_id ? 'linked' : email ? 'invited' : 'none';
    const isIdAccount = isCastIdEmail(email);
    return {
      id: String(t.id),
      name: (t.name as string | null) ?? '',
      imageUrl: imgs[0] ?? ((t.profile_image_url as string | null) || null),
      isActive: t.is_active !== false,
      status,
      loginId: email ? (isIdAccount ? email.slice(0, email.lastIndexOf('@')) : email) : null,
      isIdAccount,
      xHandle: t.user_id ? xByUser.get(String(t.user_id)) ?? null : null,
      xReq: reqByTherapist.get(String(t.id)) ?? null,
    };
  });
  return { ok: true, rows };
}

// ★★ 第2284便（2027-01-01・カッキーさん／アロマメイ様）: お店から、フクエックスをまだ開設していない子へ「開設のお願い」を送る。
//   ・送れるのは、この店のセラピストで、セラピストページに登録済み（user_id あり）・フクエックス未開設の子だけ。
//   ・同じ子へは X_OPEN_REQUEST_RESEND_DAYS 日あけないと送り直せない（「見送り」の子にも、あければもう一度送れる）。
//   ・届け方はセラピストページ（/cast）の帯だけ。メールは送らない。アカウントは作らない（開設は本人の任意）。
//   ・表 x_open_requests がまだ無い（SQL を流す前）ときは、その旨を返すだけ。
export async function sendXOpenRequests(input: { salonId: number; therapistIds: string[] }): Promise<
  | { ok: true; sent: number; recent: number; opened: number; notLinked: number }
  | { ok: false; error: string }
> {
  const auth = await assertOwner(input.salonId);
  if ('error' in auth) return { ok: false, error: auth.error };
  const ids = [...new Set((input.therapistIds ?? []).map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 500);
  if (ids.length === 0) return { ok: false, error: '送る相手がいません' };
  const svc = createServiceClient();

  // この店のセラピストだけ
  const therapists: Array<{ id: number; user_id: string | null }> = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await svc
      .from('therapists')
      .select('id, user_id')
      .eq('salon_id', input.salonId)
      .in('id', ids.slice(i, i + 100));
    if (error) return { ok: false, error: error.message };
    for (const t of data ?? []) therapists.push({ id: Number(t.id), user_id: (t.user_id as string | null) ?? null });
  }
  const linked = therapists.filter((t) => !!t.user_id);
  const notLinked = therapists.length - linked.length;

  // もう開設している子は外す（利用停止のアカウントは「開設済み」に数えない＝一覧の表示と同じ）
  const openedUsers = new Set<string>();
  const userIds = linked.map((t) => t.user_id as string);
  for (let i = 0; i < userIds.length; i += 100) {
    const { data: xs, error } = await svc
      .from('x_profiles')
      .select('auth_user_id, status')
      .in('auth_user_id', userIds.slice(i, i + 100))
      .eq('kind', 'therapist');
    if (error) return { ok: false, error: error.message };
    for (const x of xs ?? []) if (x.status !== 'rejected') openedUsers.add(String(x.auth_user_id));
  }
  const targets = linked.filter((t) => !openedUsers.has(t.user_id as string));
  const opened = linked.length - targets.length;
  if (targets.length === 0) return { ok: true, sent: 0, recent: 0, opened, notLinked };

  // 前のお願い
  const prev = new Map<number, { requested_at: string; request_count: number; status: string }>();
  for (let i = 0; i < targets.length; i += 100) {
    const { data: reqs, error } = await svc
      .from('x_open_requests')
      .select('therapist_id, status, requested_at, request_count')
      .in('therapist_id', targets.slice(i, i + 100).map((t) => t.id));
    if (error) {
      if (isXOpenRequestTableMissing(error)) return { ok: false, error: 'この機能はまだ準備中です（運営の設定が終わると使えます）。' };
      return { ok: false, error: error.message };
    }
    for (const r of reqs ?? []) prev.set(Number(r.therapist_id), { requested_at: String(r.requested_at), request_count: Number(r.request_count) || 1, status: String(r.status) });
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let sent = 0;
  let recent = 0;
  const fresh: Array<{ therapist_id: number; salon_id: number; status: 'pending'; requested_at: string; requested_by: string }> = [];
  for (const t of targets) {
    const p = prev.get(t.id);
    if (!p) { fresh.push({ therapist_id: t.id, salon_id: input.salonId, status: 'pending', requested_at: nowIso, requested_by: auth.userId }); continue; }
    if (!canSendXOpenRequest({ status: p.status === 'declined' ? 'declined' : 'pending', requestedAt: p.requested_at, respondedAt: null }, nowMs)) { recent++; continue; }
    const { error } = await svc
      .from('x_open_requests')
      .update({ status: 'pending', salon_id: input.salonId, requested_at: nowIso, requested_by: auth.userId, request_count: p.request_count + 1, responded_at: null })
      .eq('therapist_id', t.id);
    if (error) return { ok: false, error: error.message };
    sent++;
  }
  if (fresh.length > 0) {
    const { error } = await svc.from('x_open_requests').insert(fresh);
    if (error) {
      if (isXOpenRequestTableMissing(error)) return { ok: false, error: 'この機能はまだ準備中です（運営の設定が終わると使えます）。' };
      return { ok: false, error: error.message };
    }
    sent += fresh.length;
  }
  return { ok: true, sent, recent, opened, notLinked };
}
