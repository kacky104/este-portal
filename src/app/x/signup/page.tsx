import { redirect } from 'next/navigation';

// ★★ 第2118便（2026-12-15・カッキーさん）: フクエックス専用の新規登録はやめた。
//   フクエス会員ならそのまま使えるので、フクエスの会員登録へ案内する（登録後はフクエックスへ戻る）。
export const dynamic = 'force-dynamic';

export const metadata = { robots: { index: false, follow: false } };

export default function XSignupPage() {
  redirect('/login?mode=signup&redirectTo=/x');
}
