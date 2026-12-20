// 運営スタッフ（/staff）で、人ごとに出す・出さないを選べる項目（第2162便・2026-12-20・カッキーさん）。
// ★ 表 ops_staff.hidden_items に「出さない項目」を入れる（空＝全部出す）。画面から消すだけでなく、サーバーと DB でも断る。
// ★ 項目を足すときは、DB の決まり（ops_staff_hidden_items_check・追加SQL_第2162便）にも足す。
export const OPS_STAFF_ITEMS = [
  { id: 'mypage', label: 'マイページ' },
  { id: 'crm', label: 'CRM' },
  { id: 'conecf', label: 'コネックエフ' },
  { id: 'reviews', label: '口コミ管理' },
  { id: 'jobs', label: '求人管理' },
  { id: 'billing', label: '請求書' },
] as const;

export type OpsStaffItem = (typeof OPS_STAFF_ITEMS)[number]['id'];

/** 知っている項目だけを残す（重なりも除く） */
export function cleanOpsStaffItems(v: unknown): OpsStaffItem[] {
  return Array.isArray(v) ? OPS_STAFF_ITEMS.map((i) => i.id).filter((id) => v.includes(id)) : [];
}
