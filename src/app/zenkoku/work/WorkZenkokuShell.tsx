import { copyrightYear } from '@/lib/copyrightYear';
import Image from 'next/image';
import { CardLink } from '@/components/CardLink';
import { getTheme } from '@/app/lib/themes';
import { fetchThemeWallpapers } from '@/app/lib/ranking';

// ★ 第2258便（2027-01-01・カッキーさん）: フクエスワーク全国版の見本（/zenkoku/work）の外枠。
//   今の /jobs のヘッダー・フッターは「福岡メンズエステ求人」と入っているので、ここでは使わない。形は全国版のフクエス（ZenkokuShell）にそろえ、色は緑。
// ★ 第2267便（カッキーさん）: 背景を今のフクエスワークと同じ壁紙に（jobs/layout.tsx と同じ敷き方。/admin「テーマ壁紙設定」の green）。
//   壁紙が未設定・読めないときは、今の /jobs と同じ白〜薄いグリーンの無地。
export async function WorkZenkokuShell({ children }: { children: React.ReactNode }) {
  const theme = getTheme('green');
  const wallpapers = await fetchThemeWallpapers().catch(() => ({} as Record<string, string | null | undefined>));
  const wallpaperUrl = wallpapers[theme.key] ?? null;
  const bgLayerStyle: React.CSSProperties = wallpaperUrl
    ? {
        backgroundColor: theme.bg,
        backgroundImage: `linear-gradient(${theme.bg}D9, ${theme.bg}D9), url(${wallpaperUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }
    : { background: 'linear-gradient(#ffffff,#F1FAF4)' };
  return (
    <div className="relative min-h-screen flex flex-col text-slate-900">
      <div aria-hidden className="fixed inset-0 -z-10" style={bgLayerStyle} />
      <header className="sticky top-0 z-50 bg-white/90 backdrop-blur-md border-b border-emerald-100 shadow-sm">
        <div className="max-w-5xl mx-auto px-3 h-14 flex items-center justify-between">
          <CardLink href="/zenkoku/work" className="flex items-center gap-1.5 whitespace-nowrap">
            <Image src="/logo-fukuwork.png" alt="" width={64} height={64} priority className="w-8 h-8 object-contain" />
            <span className="flex flex-col gap-[3px] translate-y-[2px]">
              <span className="text-[11px] leading-none text-slate-600">メンズエステのお仕事探しなら</span>
              <span className="font-bold text-[20px] sm:text-[22px] tracking-wide leading-none bg-gradient-to-r from-[#10B981] to-[#84CC16] bg-clip-text text-transparent">フクエスワーク</span>
            </span>
          </CardLink>
          <span className="text-xs font-bold text-slate-600">全国版 準備中</span>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-emerald-100 bg-white/70 py-6">
        <div className="max-w-5xl mx-auto px-4 text-center text-xs text-slate-500">
          <p className="mb-3 flex items-center justify-center gap-2 text-sm font-medium">
            <Image src="/logo-fukuwork.png" alt="" width={40} height={40} className="w-5 h-5 object-contain" />
            フクエスワーク ～全国メンズエステ求人～
          </p>
          <div className="flex flex-wrap justify-center gap-x-5">
            <CardLink href="/zenkoku" className="py-2 hover:text-emerald-700">フクエス全国版</CardLink>
            <CardLink href="/jobs/terms" className="py-2 hover:text-emerald-700">利用規約</CardLink>
            <CardLink href="/jobs/privacy" className="py-2 hover:text-emerald-700">プライバシーポリシー</CardLink>
          </div>
          <p className="mt-2">© {copyrightYear()} フクエスワーク. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
