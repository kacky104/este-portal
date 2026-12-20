// /staff のサイドバーの並び（第2149便）。★ id は URL の ?s=。項目を足すときは page.tsx の中身も足す。
// ★ 第2155便（カッキーさん）: 書類置き場・画像フォルダはスタッフには出さない。
import type { OpsStaffItem } from '@/lib/opsStaffItems';

export type StaffSection = 'salons' | 'reviews' | 'jobs' | 'billing';

export const STAFF_NAV: { label: string; items: { id: StaffSection; label: string }[] }[] = [
  { label: '店舗管理', items: [{ id: 'salons', label: '掲載店舗一覧' }, { id: 'reviews', label: '口コミ管理' }, { id: 'jobs', label: '求人管理（フクエスワーク）' }, { id: 'billing', label: '請求書' }] },
];

export const STAFF_TITLE: Record<StaffSection, string> = Object.fromEntries(
  STAFF_NAV.flatMap((g) => g.items.map((i) => [i.id, i.label])),
) as Record<StaffSection, string>;

// ★ 第2157便: 口コミは1つの項目にまとめ、中のタブで切り替える（?s= はタブの名前）
// ★ 第2160便: 請求書だけ別ページ（/staff/billing）
export const staffHref = (id: StaffSection) => (id === 'salons' ? '/staff' : id === 'billing' ? '/staff/billing' : `/staff?s=${id}`);

export type ReviewTab = 'reviews' | 'approved' | 'hidden';
export function toReviewTab(v: unknown): ReviewTab {
  return v === 'approved' || v === 'hidden' ? v : 'reviews';
}

/** ★ 第2162便: この人に出す項目（店舗一覧は、マイページ・CRM・コネックエフのどれかが使えるとき） */
export function staffSections(hidden: readonly OpsStaffItem[]): StaffSection[] {
  const on = (i: OpsStaffItem) => !hidden.includes(i);
  return [
    ...(on('mypage') || on('crm') || on('conecf') ? ['salons' as const] : []),
    ...(['reviews', 'jobs', 'billing'] as const).filter(on),
  ];
}

export function toStaffSection(v: unknown): StaffSection {
  if (v === 'approved' || v === 'hidden') return 'reviews';
  return typeof v === 'string' && v !== 'billing' && Object.hasOwn(STAFF_TITLE, v) ? (v as StaffSection) : 'salons';
}
