// 運営スタッフが、お店のフクエックスのプロフィール設定を代わりに直す画面（第2153便・2026-12-20・カッキーさん）。
// ★ 入口は /staff → マイページ →「関連サイト」の fukuX。店舗様は使わない（お店は今までどおり /x/settings）。
// ★ 中身の欄は /x/settings と同じ部品（XSettingsForm）。色の決まりが #x-root の中だけで効くので、白テーマで囲む。
import type { Metadata } from 'next';
import Link from 'next/link';
import { resolveStaffXShop } from '@/app/lib/xStaff';
import { hasListedSalonForShowcase } from '@/app/x/xShops';
import { XSettingsForm } from '@/app/x/settings/XSettingsForm';
import { MypageStaffBar } from '@/app/mypage/MypageStaffBar';
import '@/app/x/x-theme.css';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'フクエックスの設定｜フクエス 運営スタッフ', robots: { index: false, follow: false } };

export default async function StaffFukuxSettingsPage({ searchParams }: { searchParams: Promise<{ salon?: string | string[] }> }) {
  const raw = (await searchParams).salon;
  const salonId = Number(Array.isArray(raw) ? raw[0] : raw);
  const r = await resolveStaffXShop(salonId);

  if (!r.ok) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <p className="text-[15px] leading-relaxed text-slate-700">
          {r.reason === 'none'
            ? 'このお店のフクエックスのアカウントは、まだありません。'
            : r.reason === 'error'
              ? '読み込めませんでした。時間をおいて、もう一度開いてください。'
              : 'この画面は、運営スタッフが店舗一覧から入ったときだけ開けます。'}
        </p>
        <Link href="/mypage" className="mt-5 inline-block border border-slate-800 bg-white px-4 py-2 text-[14px] font-bold text-slate-900">マイページへ</Link>
      </main>
    );
  }

  const { profile, salonName, ownerId } = r.shop;
  const autoShowcase = profile.is_verified ? await hasListedSalonForShowcase(ownerId) : false;
  return (
    <>
      <div className="sticky top-0 z-30"><MypageStaffBar salonId={salonId} salonName={salonName} /></div>
      <div id="x-root" data-x-theme="white" className="text-[color:var(--x-text-primary)]">
        <main className="mx-auto max-w-2xl px-4 pb-20">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-5 text-[14px] font-bold">
            <Link href={`/mypage?salon=${salonId}`} className="text-slate-600 hover:underline">← マイページへ戻る</Link>
            <a href={`/x/u/${encodeURIComponent(profile.handle)}`} target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline">お店のフクエックスを見る</a>
          </div>
          <div className="my-4 border border-slate-200 bg-white p-5 sm:p-6">
            <h1 className="mb-1 text-xl font-black tracking-tight">フクエックスの設定</h1>
            <p className="mb-6 text-sm text-slate-500">アカウント名・自己紹介・画像などを編集できます。</p>
            {/* 持ち主の番号は画面に渡さない */}
            <XSettingsForm profile={{ ...profile, auth_user_id: '' }} email={null} affiliatedShop={null} autoShowcase={autoShowcase} staffSalonId={salonId} />
          </div>
        </main>
      </div>
    </>
  );
}
