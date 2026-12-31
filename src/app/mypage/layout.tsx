import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { isCrmHost } from '@/lib/crmHost';
import { createClient } from '@/app/lib/supabase/server';
import { getTheme } from '@/app/lib/themes';
import { fetchThemeWallpapers } from '@/app/lib/ranking';
import { ADMIN_UUID } from '@/app/lib/admin';
import { createServiceClient } from '@/app/lib/supabase/service';
import { readOpsStop } from '@/app/lib/opsStopServer';
import { OPS_STOP_TITLE, OPS_STOP_BODY } from '@/lib/opsStop';

// /mypage 配下（オーナー専用マイページ）は検索インデックス対象外。
// robots.txt で Disallow はしない（クロールを止めると noindex を読めず残り続けるため）。
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// サーバーサイド認証ガード（2026-07-12 追加。admin/moderation の layout と同方式）。
// 従来はクライアント側 useEffect の redirect のみで、未ログインでも一瞬 UI シェルが
// レンダリングされていた（データは RLS 保護あり）。children 描画前に弾いて非対称を解消。
// オーナー本人チェック（salons.owner_id 照合）は従来どおり各 page 側のロジックが担う。
// cookie を読むため /mypage は動的レンダリングになる（ログイン必須ページなので正しい挙動）。
export default async function MypageLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // 未ログインはオーナーログインへ（クライアント側の従来遷移先と同じ）。
  // ★ 第631便: fukuescrm.com（CRM ドメイン）では CRM 専用のログイン（/login → /crm/login）へ。
  if (!user) {
    const h = await headers();
    if (isCrmHost(h.get('x-forwarded-host') ?? h.get('host'))) redirect('/login');
    // ★ 第821便: ログインしたら【開こうとしたページ】へ戻す（★ 請求書のメールのリンクなど）。
    //   ★ 戻り先は /mypage の中だけ（★ proxy.ts が入れた x-fukues-path・// で始まるものは使わない）。
    const want = h.get('x-fukues-path') ?? '';
    const back = want.startsWith('/mypage') && !want.startsWith('//') ? want : '/mypage';
    redirect(`/owner/login?redirectTo=${encodeURIComponent(back)}`);
  }

  // ★ 背景はシルバーテーマ＋テーマ壁紙（theme_wallpapers の silver）。2026-09-06・カッキーさんの指示。
  //   ★ /salons と同じ方式。★ 壁紙の上に theme.bg の85%不透明（D9）を重ねて、
  //     入力欄や文字が読みにくくならないようにする。
  //   ★ 壁紙が未設定なら、ただの地色（theme.bg）になる。★ 読めなくても画面は止めない。
  const theme = getTheme('silver');
  const wallpapers = await fetchThemeWallpapers();
  const wallpaperUrl = wallpapers[theme.key] ?? null;
  const bgStyle = {
    backgroundColor: theme.bg,
    ...(wallpaperUrl
      ? {
          backgroundImage: `linear-gradient(${theme.bg}D9, ${theme.bg}D9), url(${wallpaperUrl})`,
          backgroundSize: 'cover' as const,
          backgroundPosition: 'center' as const,
          backgroundAttachment: 'fixed' as const,
        }
      : {}),
  };

  // ★★ 第2217便（2026-12-31・カッキーさん）: 運営が利用を止めている店の店舗様には、マイページの中を出さない。
  //   ・見る店は /mypage と同じ引き方（自分の店・非表示でない店を先に・id の若い順の1件）。
  //   ・運営本人は対象外。運営スタッフは自分の店を持たないので、ここでは止まらない。
  //   ・★ 読めなかったときは止めない（readOpsStop が null を返す）。ここで例外が出ても画面は出す。
  //   ・理由は書かない（お店のスタッフも見る画面のため）。
  if (user.id !== ADMIN_UUID) {
    let stopped = false;
    try {
      const { data: own } = await supabase
        .from('salons').select('id').eq('owner_id', user.id)
        .order('is_hidden', { ascending: true }).order('id', { ascending: true }).limit(1).maybeSingle();
      if (own) stopped = (await readOpsStop(createServiceClient(), Number(own.id))) !== null;
    } catch {
      stopped = false;
    }
    if (stopped) {
      return (
        <div className="mypage-font min-h-screen flex items-center justify-center px-4" style={bgStyle}>
          <div className="w-full max-w-sm bg-white border border-slate-200 shadow-sm p-7 text-center space-y-3">
            <p className="text-[16px] font-black text-slate-800">{OPS_STOP_TITLE}</p>
            <p className="text-[14px] text-slate-500 leading-relaxed">{OPS_STOP_BODY}</p>
          </div>
        </div>
      );
    }
  }

  // ★ 第935便: 文字の形はコネックエフと同じ（globals.css の .mypage-font）
  return <div className="mypage-font min-h-screen" style={bgStyle}>{children}</div>;
}
