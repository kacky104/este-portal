// /staff のサイドバーの並び（第2149便）。★ id は URL の ?s=。項目を足すときは page.tsx の中身も足す。
export type StaffSection = 'salons' | 'reviews' | 'approved' | 'hidden' | 'jobs' | 'docs' | 'images';

export const STAFF_NAV: { label: string; items: { id: StaffSection; label: string }[] }[] = [
  { label: '店舗管理', items: [{ id: 'salons', label: '掲載店舗一覧' }] },
  { label: '口コミ', items: [{ id: 'reviews', label: '口コミ審査' }, { id: 'approved', label: '承認済みの口コミ' }, { id: 'hidden', label: '非公開の口コミ' }] },
  { label: '求人・書類', items: [{ id: 'jobs', label: '求人管理（フクエスワーク）' }, { id: 'docs', label: '書類置き場（PDF・Word）' }, { id: 'images', label: '画像フォルダ' }] },
];

export const STAFF_TITLE: Record<StaffSection, string> = Object.fromEntries(
  STAFF_NAV.flatMap((g) => g.items.map((i) => [i.id, i.label])),
) as Record<StaffSection, string>;

export function toStaffSection(v: unknown): StaffSection {
  return typeof v === 'string' && Object.hasOwn(STAFF_TITLE, v) ? (v as StaffSection) : 'salons';
}
