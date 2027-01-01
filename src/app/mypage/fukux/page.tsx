// fukuX（フクエックス）開設のご案内（第1162便・2026-10-04）。
// ★★ 第2290便（2027-01-02・カッキーさん）: ここから、お店が自分で開設できるようにした。
//   ・マイページのフクエックスの画像バナー → このページ（かんたんな説明）→「フクエックスを開設する」→ その場でお店のアカウントができる。
//   ・お店のフクエックスを作れる入口は、このページのボタンだけ（決まりは src/app/lib/xShopOpen.ts）。
//     運営に依頼して作ってもらう形（第1665・1751便）と、別の ID・パスワードを渡す説明はやめた（マイページと同じログインで使える）。
//   ・運営・運営スタッフは、お店のマイページ（/staff から）に入ってバナーを押すと、同じボタンで代理開設できる（?salon=番号）。
// ★ 本文は画像1枚（fukux-intro.webp）だったのを、文字に作り直した（画像の中の「運営が作ってお渡しします」が今の形と合わなくなったため。
//   文字なら、説明が変わってもここを直すだけで済む）。写真だけ、元の画像から切り出して使っている（fukux-intro-photo.webp）。
//   元の画像 public/mypage/fukux/fukux-intro.webp と FukuxRequestButton.tsx は、使っていないが残してある。
// ★ 数字（+10点）は人気セラピストランキングの開設の加点（決まりは 2026-10-01）。変えたらここも直す。
import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { resolveShopXTarget } from '@/app/lib/xShopOpen';
import { FukuxOpenButton } from './FukuxOpenButton';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'fukuX 開設のご案内｜フクエス マイページ', robots: { index: false, follow: false } };

const CANNOT: Record<string, string> = {
  free_plan: 'フクエックスの店舗アカウントは、有料プランのお店が開設できます。',
  hidden: 'このお店は掲載が始まっていないため、まだ開設できません。掲載が始まると、ここから開設できます。',
  stopped: '現在、このお店ではフクエックスを開設できません。運営事務局へお問い合わせください。',
  other_kind: 'このログインには、すでに別の種類のフクエックスのアカウントがあります。運営事務局へお問い合わせください。',
  frozen: 'このお店のフクエックスのアカウントは、現在ご利用いただけません。運営事務局へお問い合わせください。',
};

function Step({ n, title, note }: { n: number; title: React.ReactNode; note?: string }) {
  return (
    <li className="relative flex-1 border border-slate-200 bg-white px-4 pb-5 pt-11 text-center shadow-sm">
      <span className="absolute left-3 top-3 flex h-7 w-7 items-center justify-center rounded-full bg-[#6d45c4] text-[14px] font-black text-white">{n}</span>
      <p className="text-[15px] font-black leading-relaxed text-slate-900">{title}</p>
      {note && <p className="mt-1.5 text-[12px] leading-relaxed text-slate-500">{note}</p>}
    </li>
  );
}

function Auto({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li className="border border-slate-200 bg-white px-4 py-3.5 shadow-sm">
      <p className="text-[15px] font-black text-[#5b34ad]">{title}</p>
      <p className="mt-1 text-[13px] leading-relaxed text-slate-700">{children}</p>
    </li>
  );
}

export default async function FukuxIntroPage({ searchParams }: { searchParams: Promise<{ salon?: string | string[] }> }) {
  const raw = (await searchParams).salon;
  const first = Array.isArray(raw) ? raw[0] : raw;
  const staffSalonId = first && /^[1-9][0-9]{0,11}$/.test(first) ? Number(first) : null;
  const t = await resolveShopXTarget(staffSalonId);
  const backHref = staffSalonId != null ? `/mypage?salon=${staffSalonId}` : '/mypage';
  const proxy = t.ok && t.proxy;

  return (
    <main className="min-h-screen bg-[#faf7ff] px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-3xl">
        <div className="border border-slate-200 border-t-[6px] border-t-[#6d45c4] bg-white px-5 py-6 sm:px-8 sm:py-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="flex items-baseline gap-3">
              <span className="text-[30px] font-black leading-none tracking-wide text-slate-900 sm:text-[36px]">fuku<span className="text-[#6d45c4]">X</span></span>
              <span className="text-[14px] font-bold text-[#6d45c4]">開設のご案内</span>
            </p>
            <span className="rounded-full bg-violet-100 px-3 py-1 text-[12px] font-bold text-[#5b34ad]">フクエス掲載店さまへ</span>
          </div>

          <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <h1 className="text-[26px] font-black leading-snug text-slate-900 sm:text-[32px]">
                開設は<span className="text-[#6d45c4]">「ボタン1つ」</span>だけ。
              </h1>
              <p className="mt-3 text-[15px] font-bold leading-relaxed text-slate-800">
                フクエックスは、メンズエステ専用のSNSです。<br />
                開設したあとは、ほとんど自動で回ります。
              </p>
              <p className="mt-4 rounded-lg bg-violet-50 px-4 py-3 text-[13.5px] leading-relaxed text-slate-700">
                お店の fukuX アカウントは、<b className="text-[#5b34ad]">このページの下のボタンですぐに作れます。</b><br />
                マイページと同じログインのまま使えます。利用は無料です。
              </p>
            </div>
            <Image src="/mypage/fukux/fukux-intro-photo.webp" alt="" width={460} height={532} sizes="(max-width: 639px) 60vw, 220px"
              className="mx-auto h-auto w-[60%] max-w-[220px] flex-none rounded-2xl sm:mx-0 sm:w-[220px]" />
          </div>

          <h2 className="mt-8 flex items-baseline gap-3 text-[20px] font-black text-slate-900"><span className="text-[13px] font-bold text-[#6d45c4]">01</span>お店がやること</h2>
          <ol className="mt-3 flex flex-col gap-2.5 sm:flex-row">
            <Step n={1} title={<>下の<br className="hidden sm:inline" />「開設する」を押す</>} />
            <Step n={2} title={<>セラピストの「QR」を<br className="hidden sm:inline" />「LINEで送る」</>} note="マイページのセラピスト一覧から" />
            <Step n={3} title={<>女の子を選んで<br className="hidden sm:inline" />送信する</>} />
          </ol>
          <p className="mt-2.5 text-[12.5px] leading-relaxed text-slate-600">
            2・3 は、セラピストページへの招待を送る手順です。<b className="text-[#5b34ad]">すでにセラピストページを使っている子は、この手順もいりません。</b>
          </p>

          <div className="mt-6 rounded-2xl bg-[#6d45c4] px-5 py-4 text-white">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="flex items-baseline gap-3 text-[18px] font-black"><span className="text-[13px] font-bold text-violet-200">02</span>女の子がやること</h2>
              <span className="rounded-full bg-white/20 px-3 py-0.5 text-[12px] font-bold">最初の1回だけ</span>
            </div>
            <p className="mt-2 text-[14.5px] font-bold leading-relaxed">セラピストページの「開設する」を押すだけ。</p>
          </div>

          <h2 className="mt-7 flex items-baseline gap-3 text-[20px] font-black text-slate-900"><span className="text-[13px] font-bold text-[#6d45c4]">03</span>そのあとは、ぜんぶ自動</h2>
          <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Auto title="写メ日記">フクエスに書けば、fukuX にも自動で掲載されます。</Auto>
            <Auto title="出勤予定">フクエスの出勤が、そのまま表示されます。</Auto>
            <Auto title="毎日の紹介">運営が毎日12時台・18時台に、出勤中の子を紹介します。</Auto>
            <Auto title="ランキング">開設した子は、人気セラピスト<b>ランキングで毎週 +10点。</b></Auto>
          </ul>
        </div>

        {/* ── 開設のボタン（このページのいちばん下） ── */}
        <div className="mt-5 pb-8">
          {proxy && t.ok && (
            <p className="mb-3 border border-amber-300 bg-amber-50 px-3 py-2 text-center text-[13px] font-bold text-amber-900">
              運営として「{t.salonName}」の代わりに開設します。アカウントの持ち主は、お店のオーナー様のログインになります。
            </p>
          )}
          {!t.ok ? (
            <div className="border border-slate-200 bg-white px-4 py-6 text-center">
              <p className="text-[14px] leading-relaxed text-slate-700">
                {t.reason === 'login' ? 'ログインしてから、もう一度開いてください。'
                  : t.reason === 'denied' ? 'このお店のフクエックスは、お店のオーナー様か運営だけが開設できます。'
                  : t.reason === 'no_salon' ? 'お店の情報が見つかりませんでした。マイページから開き直してください。'
                  : '読み込めませんでした。時間をおいて、もう一度開いてください。'}
              </p>
              <Link href={backHref} className="mt-4 inline-block border-2 border-[#6d45c4] bg-white px-6 py-3 text-[14px] font-bold text-[#5b34ad]">マイページへ戻る</Link>
            </div>
          ) : t.state === 'opened' && t.handle ? (
            <div className="border-2 border-[#6d45c4] bg-violet-50 px-4 py-5 text-center">
              <p className="text-[16px] font-black text-[#5b34ad]">「{t.salonName}」のフクエックスは、開設済みです</p>
              <p className="mt-1 text-[13px] text-slate-600">ID：<b className="font-mono text-slate-900">@{t.handle}</b></p>
              <div className="mt-4 flex flex-col justify-center gap-2.5 sm:flex-row">
                <a href={`/x/u/${encodeURIComponent(t.handle)}`} {...(proxy ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                  className="flex items-center justify-center bg-gradient-to-r from-[#5b34ad] to-[#7c4ddb] px-6 py-3.5 text-[15px] font-black text-white shadow hover:opacity-95">
                  お店のフクエックスを{proxy ? '見る' : '開く →'}
                </a>
                <Link href={backHref} className="flex items-center justify-center border-2 border-[#6d45c4] bg-white px-6 py-3.5 text-[15px] font-bold text-[#5b34ad] hover:bg-violet-50">マイページへ戻る</Link>
              </div>
            </div>
          ) : t.state === 'can' ? (
            <FukuxOpenButton salonName={t.salonName} staffSalonId={staffSalonId} backHref={backHref} />
          ) : (
            <div className="border border-slate-200 bg-white px-4 py-6 text-center">
              <p className="text-[14px] font-bold leading-relaxed text-slate-700">{CANNOT[t.state] ?? '現在、開設できません。'}</p>
              <Link href={backHref} className="mt-4 inline-block border-2 border-[#6d45c4] bg-white px-6 py-3 text-[14px] font-bold text-[#5b34ad]">マイページへ戻る</Link>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
