import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getXContext } from '../xProfile';
import { getMyXStartRole } from '@/app/actions/xProfile';
import { XLogo } from '../XLogo';
import { MemberStartButton } from './MemberStartButton';

// ★★ 第2118便（2026-12-15・カッキーさん）: 種別を選んで開設する画面をやめた。
//   ・会員 … 「フクエス会員としてはじめる」1つ（ふだんは、いいね・フォローなどを初めて押したときに裏で作られるので、ここに来ることは少ない）
//   ・お店のオーナー … お店のアカウントは運営へのお申し込みで作成（/admin から運営が作る）
//   ・セラピスト … セラピストページ（/cast）のワンタップ開設へ
//   ★ 旧 OnboardingForm.tsx は使っていない（残してある）。

export const dynamic = 'force-dynamic';

// 登録導線（ログイン必須）のため検索インデックス対象外（noindex,nofollow）。
export const metadata = { robots: { index: false, follow: false } };

export default async function XOnboardingPage() {
  const { userId, profile } = await getXContext();

  // 未ログインはログインへ。
  if (!userId) redirect('/x/login');
  // 既に開設済みならトップへ（1 auth ユーザー = 1 x_profiles）。
  if (profile) redirect('/x');

  const r = await getMyXStartRole();
  const role = r.ok ? r.role : 'member';
  const btn = 'block w-full py-3 rounded-xl text-center text-white font-bold text-sm shadow-md hover:opacity-95 transition-opacity';
  const grad = { background: 'linear-gradient(100deg,#6366F1,#8B5CF6)' };

  return (
    <div className="x-card my-6 p-6 rounded-2xl bg-[color:var(--x-surface-translucent)] backdrop-blur-md border border-white/40 shadow-[0_4px_16px_rgba(109,40,217,0.3)]">
      <div className="mb-6 flex flex-row flex-wrap items-center gap-2.5">
        <h1 className="text-2xl font-black tracking-tight bg-gradient-to-r from-indigo-600 to-fuchsia-600 bg-clip-text text-transparent w-fit">
          フクエックスをはじめる
        </h1>
        <div className="flex-shrink-0">
          <XLogo size="md" />
        </div>
      </div>

      {role === 'owner' ? (
        <>
          <p className="text-sm text-[color:var(--x-text-primary)] leading-relaxed mb-6">
            お店のアカウントは、<strong>運営へのお申し込み</strong>で作成します。お問い合わせからご連絡ください。作成後は、いまのログインのままお使いいただけます。
          </p>
          <Link href="/contact" className={btn} style={grad}>運営に問い合わせる</Link>
        </>
      ) : role === 'therapist' ? (
        <>
          <p className="text-sm text-[color:var(--x-text-primary)] leading-relaxed mb-6">
            セラピストのアカウントは、<strong>セラピストページ</strong>からボタン1つで開設できます。
          </p>
          <Link href="/cast" className={btn} style={grad}>セラピストページへ</Link>
        </>
      ) : (
        <>
          <p className="text-sm text-[color:var(--x-text-primary)] leading-relaxed mb-6">
            フクエス会員の方は、そのままフクエックスをお使いいただけます。お気に入りのセラピストやお店をフォローしてみましょう。
          </p>
          <MemberStartButton />
        </>
      )}
    </div>
  );
}
