import Image from 'next/image';
import { CardLink } from '@/components/CardLink';

// ★ 第2221便: 全国版の見本ページ（/zenkoku）の外枠。
//   今の共通ヘッダー・フッターは福岡のエリアへのリンクと、いまの料金の案内（/listing）を含むので、ここでは使わない。
export function ZenkokuShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      <header className="sticky top-0 z-50 bg-white/90 backdrop-blur-md border-b border-slate-200 shadow-sm">
        <div className="max-w-5xl mx-auto px-3 h-14 flex items-center justify-between">
          <CardLink href="/zenkoku" className="flex items-center gap-1.5 whitespace-nowrap">
            <Image src="/logo.png" alt="" width={28} height={28} priority className="w-7 h-7" />
            <span className="font-bold text-[20px] sm:text-[22px] tracking-wide leading-none bg-gradient-to-r from-[#FB923C] to-[#DB2777] bg-clip-text text-transparent">フクエス</span>
          </CardLink>
          <span className="text-xs font-bold text-slate-600">全国版 準備中</span>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-slate-200 bg-white py-6">
        <div className="max-w-5xl mx-auto px-4 text-center text-xs text-slate-500">
          <div className="flex justify-center gap-5">
            <CardLink href="/terms" className="py-2 hover:text-pink-600">利用規約</CardLink>
            <CardLink href="/privacy" className="py-2 hover:text-pink-600">プライバシーポリシー</CardLink>
          </div>
          <p className="mt-2">© 2026 フクエス. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}
