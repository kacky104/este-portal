// 運営スタッフ（運営の手伝いをする人）の判定（第2142便・2026-12-20・カッキーさん）。
//
// ★ 名簿は表 ops_staff（追加SQL_第2142便）。/admin の「運営スタッフ」で足す・止める。止めたら、次の操作から使えない。
// ★★ 運営本人（ADMIN_UUID）とは別もの。/admin・契約・ポイント・振込先などは、スタッフには開けない（そちらは ADMIN_UUID のまま）。
// ★★ お店の中に入れるのは、/staff で【入る理由】を選んでから OPS_STAFF_ENTRY_HOURS 時間だけ。
//   「データの取り扱い」§4（担当者が店舗データを見るのは、障害の調査と利用店舗から頼まれたときだけ）に合わせるため。
//   URL を直接開いても、記録が無ければここで断る（画面の出し分けに頼らない）。
// ★ 読めなかったときは必ず false（通さない）。
// ★ 店舗様の操作を遅くしないため、呼ぶのは「オーナー本人でも運営本人でもない」と分かったあとだけにする。
// ★ 'use server' は付けない（下請け。action からだけ呼ぶ）。
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID, MODERATOR_UUIDS } from '@/app/lib/admin';
import { staffPinExpiresAt } from '@/app/lib/opsStaffPin';
import { cleanOpsStaffItems, type OpsStaffItem } from '@/lib/opsStaffItems';

export type OpsStaffService = 'crm' | 'conecf' | 'mypage';
export const OPS_STAFF_ENTRY_HOURS = 12;

/** ★ 第2162便: 動いているスタッフの「出さない項目」。名簿にいない・止めている・読めないときは null（通さない） */
export async function readOpsStaffHidden(userId: string | null | undefined): Promise<OpsStaffItem[] | null> {
  if (!userId) return null;
  const { data, error } = await createServiceClient()
    .from('ops_staff').select('hidden_items').eq('user_id', userId).eq('is_active', true).maybeSingle();
  if (error) { console.error('[opsStaff] 名簿を読めませんでした', error.message); return null; }
  return data ? cleanOpsStaffItems(data.hidden_items) : null;
}

/** 名簿にいて、止められていないか（★ 項目ごとの許可は見ない。仕事の口では staffMayOperate・canModerate を使う） */
export async function isActiveOpsStaff(userId: string | null | undefined): Promise<boolean> {
  return (await readOpsStaffHidden(userId)) !== null;
}

/** ★ 第2162便: 動いているスタッフで、この項目を使ってよいか */
export async function opsStaffCan(userId: string | null | undefined, item: OpsStaffItem): Promise<boolean> {
  const hidden = await readOpsStaffHidden(userId);
  return hidden !== null && !hidden.includes(item);
}

/** いま、その店の中を操作してよいスタッフか（動いているスタッフ＋入る理由の記録が新しい） */
export async function staffMayOperate(userId: string | null | undefined, salonId: number, service: OpsStaffService | OpsStaffService[]): Promise<boolean> {
  return (await staffEntryExpiresAt(userId, salonId, service)) !== null;
}

/** ★ 第2145便: 入っていられる時刻（ISO）。入っていない・読めないときは null */
export async function staffEntryExpiresAt(userId: string | null | undefined, salonId: number, service: OpsStaffService | OpsStaffService[]): Promise<string | null> {
  if (!userId || !Number.isInteger(salonId) || salonId <= 0) return null;
  const hidden = await readOpsStaffHidden(userId);
  if (hidden === null) return null;
  // ★ 第2162便: 出さないことにした項目は、12時間以内に入っていても、その場で使えなくする
  const services = (Array.isArray(service) ? service : [service]).filter((s) => !hidden.includes(s));
  if (services.length === 0) return null;
  const since = new Date(Date.now() - OPS_STAFF_ENTRY_HOURS * 3600_000).toISOString();
  const { data, error } = await createServiceClient()
    .from('ops_staff_logs').select('created_at')
    .eq('user_id', userId).eq('salon_id', salonId).in('service', services).gte('created_at', since)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) { console.error('[opsStaff] 記録を読めませんでした', error.message); return null; }
  return data ? new Date(Date.parse(String(data.created_at)) + OPS_STAFF_ENTRY_HOURS * 3600_000).toISOString() : null;
}

/**
 * ★ 第2144便: コネックエフへの切り替えを押してよいか＝いちばん新しい入った記録が「お店から頼まれた」のときだけ。
 * ★ 読めなかったときは false（通さない）
 */
export async function staffEnteredByRequest(userId: string, salonId: number): Promise<boolean> {
  const since = new Date(Date.now() - OPS_STAFF_ENTRY_HOURS * 3600_000).toISOString();
  const { data, error } = await createServiceClient()
    .from('ops_staff_logs').select('reason')
    .eq('user_id', userId).eq('salon_id', salonId).eq('service', 'conecf').gte('created_at', since)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (error) { console.error('[opsStaff] 記録を読めませんでした', error.message); return false; }
  return data?.reason === 'request';
}

/** ★ 第2144便: 切り替えを押した記録（/admin「お店に入った記録」に出る）。★ 残せなかったら false＝切り替えない */
export async function recordStaffConecfSwitch(userId: string, salonId: number): Promise<boolean> {
  const svc = createServiceClient();
  const { data: me } = await svc.from('ops_staff').select('name').eq('user_id', userId).maybeSingle();
  const { error } = await svc.from('ops_staff_logs').insert({
    user_id: userId, staff_name: String(me?.name ?? ''), salon_id: salonId, service: 'conecf', reason: 'request',
    memo: '★ コネックエフへの切り替えを押しました（お店の了承・他社サービスの解除を確認）',
  });
  if (error) { console.error('[opsStaff] 切り替えの記録を残せませんでした', error.message); return false; }
  return true;
}

/** 口コミ審査・求人・請求書をしてよい人か（審査スタッフは全部・運営スタッフは項目ごと。★ 第2163便: 4つの数字を入れてあるブラウザだけ） */
export async function canModerate(userId: string | null | undefined, item: 'reviews' | 'jobs' | 'billing'): Promise<boolean> {
  if (!userId) return false;
  return MODERATOR_UUIDS.includes(userId) || ((await opsStaffCan(userId, item)) && (await staffPinExpiresAt(userId)) !== null);
}

/** /staff を開いてよい人か（運営本人も確認のため開ける） */
export async function canOpenStaffPage(userId: string | null | undefined): Promise<boolean> {
  return !!userId && (userId === ADMIN_UUID || (await isActiveOpsStaff(userId)));
}
