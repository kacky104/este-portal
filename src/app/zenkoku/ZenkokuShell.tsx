import { copyrightYear } from '@/lib/copyrightYear';
import Image from 'next/image';
import { CardLink } from '@/components/CardLink';

// ★ 第2221便: 全国版の見本ページ（/zenkoku）の外枠。
//   今の共通ヘッダー・フッターは福岡のエリアへのリンクと、いまの料金の案内（/listing）を含むので、ここでは使わない。
// ★ 第2226便（カッキーさん）: フッターの一言は県ごとに変える（熊本なら「～熊本メンズエステポータル～」。福岡の今のフッターと同じ形）。
export function ZenkokuShell({ children, brand }: { children: React.ReactNode; brand: string }) {
  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      <header className="sticky top-0 z-50 bg-white/90 backdrop-blur-md border-b border-slate-200 shadow-sm">
        <div className="max-w-5xl mx-auto px-3 h-14 flex items-center justify-between">
          <CardLink href="/zenkoku" className="flex items-center gap-1.5 whitespace-nowrap">
            <Image src="/logo.png" alt="" width={32} height={32} priority className="w-8 h-8" />
            {/* ★ 第2236便（カッキーさん）: ことばはロゴと一体に（上に小さく「至福のエステ探しなら」→ 続けて「フクエス」と読める）。ヘッダーの高さは 56px のまま。 */}
            <span className="flex flex-col gap-[3px] translate-y-[2px]">{/* ★ 第2241便: カタカナは文字の下に空きがあるので、見た目の上下をそろえるため 2px 下げる */}
              <span className="text-[11px] leading-none text-slate-600">至福のエステ探しなら</span>
              <span className="font-bold text-[20px] sm:text-[22px] tracking-wide leading-none bg-gradient-to-r from-[#FB923C] to-[#DB2777] bg-clip-text text-transparent">フクエス</span>
            </span>
          </CardLink>
          <span className="text-xs font-bold text-slate-600">全国版 準備中</span>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-slate-200 bg-white py-6">
        <div className="max-w-5xl mx-auto px-4 text-center text-xs text-slate-500">
          <p className="mb-3 flex items-center justify-center gap-2 text-sm font-medium">
            <Image src="/logo.png" alt="" width={20} height={20} className="w-5 h-5" />
            フクエス ～{brand}～
          </p>
          <div className="flex flex-wrap justify-center gap-x-5">
            <CardLink href="/zenkoku/work" className="py-2 hover:text-pink-600">求人・お仕事探し（フクエスワーク）</CardLink>
            <CardLink href="/zenkoku/x" className="py-2 hover:text-pink-600">メンズエステ専用SNS（フクエックス）</CardLink>
            {/* ★ 第2295便: コラム・用語集（今の福岡のフッターと同じ行き先） */}
            <CardLink href="/column" className="py-2 hover:text-pink-600">コラム</CardLink>
            <CardLink href="/glossary" className="py-2 hover:text-pink-600">用語集</CardLink>
            <CardLink href="/terms" className="py-2 hover:text-pink-600">利用規約</CardLink>
            <CardLink href="/privacy" className="py-2 hover:text-pink-600">プライバシーポリシー</CardLink>
          </div>
          <p className="mt-2">© {copyrightYear()} フクエス. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
