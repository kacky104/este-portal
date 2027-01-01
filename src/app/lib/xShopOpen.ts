// ★★ 第2290便（2027-01-02・カッキーさん）: お店のフクエックス（店舗アカウント）は、マイページの「開設する」ボタンだけから作る。
//   ・入口：マイページのフクエックスの画像バナー →「fukuX 開設のご案内」（/mypage/fukux）→「開設する」。
//   ・押せる人：そのお店のオーナー本人／運営（本人）／運営スタッフ（/staff からそのお店のマイページに入っているとき＝代理開設）。
//   ・作れるお店：有料プラン（listing_plan = 'standard'）で掲載中（非表示でない）・利用を止めていないお店。
//   ・アカウントは1つのログインに1つ（同じログインで複数のお店を持っていても1つ）。持ち主はお店のオーナーのログイン。
//   ・開設と同時に、店舗情報の「fukuX URL」（salons.fukux_url）へ自動で書く。手では入力できない（マイページの欄は表示だけ）。
//   ・/x からは今までどおり作れない（追加SQL_第2118便 の x_profiles_insert）。/x/admin の「お店のアカウントを作る」は画面から外した。
// ★ 'use server' は付けない（下請け。action とページからだけ呼ぶ）。DB は service_role で読む・書く（判定はここで済ませる）。
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { staffMayOperate } from '@/app/lib/opsStaff';
import { readOpsStop } from '@/app/lib/opsStopServer';
import { FUKUES_ORIGIN } from '@/lib/crmHost';

type Svc = ReturnType<typeof createServiceClient>;
type SalonRow = { id: number; name: string | null; owner_id: string | null; listing_plan: string | null; is_hidden: boolean | null };

export type ShopXTarget =
  | { ok: false; reason: 'login' | 'denied' | 'no_salon' | 'error' }
  | {
      ok: true;
      svc: Svc;
      /** 押している人（オーナー本人か、運営・運営スタッフ） */
      actorId: string;
      /** 代理（運営・運営スタッフがお店の番号つきで開いている） */
      proxy: boolean;
      salonId: number;
      salonName: string;
      ownerId: string;
      /** 開設できる状態か。できないときは理由 */
      state: 'can' | 'opened' | 'free_plan' | 'hidden' | 'stopped' | 'other_kind' | 'frozen';
      /** 開設済みのときの ID */
      handle: string | null;
    };

/** お店のフクエックスの URL（店舗情報に入れる形） */
export function shopXUrl(handle: string): string {
  return `${FUKUES_ORIGIN}/x/u/${encodeURIComponent(handle)}`;
}

/**
 * だれが・どのお店のフクエックスを開設しようとしているかを確かめる。
 * staffSalonId … 運営・運営スタッフがお店のマイページから開いているときの店の番号（?salon=）。お店のオーナーは付けない。
 */
export async function resolveShopXTarget(staffSalonId?: number | null): Promise<ShopXTarget> {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return { ok: false, reason: 'login' };
  const svc = createServiceClient();

  let salon: SalonRow | null = null;
  let proxy = false;
  if (staffSalonId != null) {
    const id = Number(staffSalonId);
    if (!Number.isInteger(id) || id <= 0) return { ok: false, reason: 'denied' };
    const { data, error } = await svc.from('salons').select('id, name, owner_id, listing_plan, is_hidden').eq('id', id).maybeSingle();
    if (error) return { ok: false, reason: 'error' };
    if (!data) return { ok: false, reason: 'no_salon' };
    const isOwner = (data.owner_id as string | null) === user.id;
    if (!isOwner && user.id !== ADMIN_UUID && !(await staffMayOperate(user.id, id, 'mypage'))) return { ok: false, reason: 'denied' };
    proxy = !isOwner;
    salon = data as SalonRow;
  } else {
    // オーナー本人：自分のお店（同じログインで複数あるときは、開設できるお店を先に・番号の若い順）
    const { data, error } = await svc.from('salons').select('id, name, owner_id, listing_plan, is_hidden').eq('owner_id', user.id).order('id', { ascending: true });
    if (error) return { ok: false, reason: 'error' };
    const list = (data ?? []) as SalonRow[];
    if (list.length === 0) return { ok: false, reason: 'no_salon' };
    salon = list.find((s) => s.listing_plan === 'standard' && s.is_hidden !== true) ?? list[0];
  }
  if (!salon || !salon.owner_id) return { ok: false, reason: 'no_salon' };
  const ownerId = String(salon.owner_id);
  const base = { ok: true as const, svc, actorId: user.id, proxy, salonId: Number(salon.id), salonName: String(salon.name ?? ''), ownerId };

  // すでにアカウントがあるか（1つのログインに1つ）
  const { data: ex, error: exErr } = await svc.from('x_profiles').select('handle, kind, status').eq('auth_user_id', ownerId).limit(1);
  if (exErr) return { ok: false, reason: 'error' };
  const cur = ex?.[0];
  if (cur) {
    if (cur.kind !== 'shop') return { ...base, state: 'other_kind', handle: null };
    if (cur.status === 'rejected') return { ...base, state: 'frozen', handle: null };
    return { ...base, state: 'opened', handle: String(cur.handle) };
  }
  if (salon.is_hidden === true) return { ...base, state: 'hidden', handle: null };
  if (salon.listing_plan !== 'standard') return { ...base, state: 'free_plan', handle: null };
  if ((await readOpsStop(svc, Number(salon.id))) !== null) return { ...base, state: 'stopped', handle: null };
  return { ...base, state: 'can', handle: null };
}

/**
 * 店舗情報の「fukuX URL」を、そのオーナーのお店（有料プランで掲載中）に書く。開設したとき・ID を変えたときに呼ぶ。
 * 書けなくても例外は投げない（アカウントはもうできているので、呼ぶ側は成功として返す）。戻り値＝書けたか。
 */
export async function syncShopXUrl(svc: Svc, ownerId: string, handle: string): Promise<boolean> {
  const { error } = await svc
    .from('salons')
    .update({ fukux_url: shopXUrl(handle) })
    .eq('owner_id', ownerId)
    .eq('listing_plan', 'standard');
  if (error) {
    console.error('[xShopOpen] fukuX URL を書けなかった', ownerId, error.code, error.message);
    return false;
  }
  return true;
}
