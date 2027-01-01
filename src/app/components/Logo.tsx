import { LogoHomeLink } from './LogoHomeLink';
import Image from 'next/image';

// ヘッダー共通ロゴ。ロゴ画像（/logo.png）＋「フクエス」グラデ文字。
// ★ 第488便（カッキーさん）: サブテキスト「～福岡メンズエステポータル～」は外した。
// 全ヘッダーでベタ書きしていたマークアップをここに集約。リンク先は / 。
// ★ 第1554便: スマホは少し小さく・折り返さない（ヘッダーにポイントが入って文字が縦に割れたため）。幅 380px 未満は画像だけ。
// 画像とリンクのみのためサーバーコンポーネントのまま（'use client' 不要）。
// ★ 第1617便: TOP でロゴを押したら一番上へ戻して読み込み直す（リンク部分だけ LogoHomeLink＝クライアント）。
// ★ 第2273便（2027-01-01・カッキーさん）: 全国版の見本と同じ、ことば入りのロゴに（上に小さく「至福のエステ探しなら」→ 続けて「フクエス」）。
//   スマホのヘッダーはアイコンが多く幅に余裕がないので、ことばは幅 390px から・小さめの字で出す（第2274便で少し大きく＝9.5px／420px から 10.5px・字間を少し詰めた。380〜389px は「フクエス」だけ・379px 以下は画像だけ＝今までどおり）。
export function Logo() {
  return (
    <LogoHomeLink className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0 whitespace-nowrap">
      <Image
        src="/logo.png"
        alt="フクエス"
        width={32}
        height={32}
        priority
        className="w-6 h-6 sm:w-8 sm:h-8 flex-shrink-0"
      />
      <span className="flex flex-col gap-[2px] sm:gap-[3px] translate-y-[1px] sm:translate-y-[2px] max-[379px]:hidden">
        <span className="hidden min-[390px]:block text-[9.5px] min-[420px]:text-[10.5px] sm:text-[11px] tracking-tight sm:tracking-normal leading-none text-slate-600">至福のエステ探しなら</span>
        <span className="font-bold text-[18px] sm:text-[22px] tracking-wide leading-none inline-block" style={{ background: 'linear-gradient(95deg,#FB923C,#DB2777)', WebkitBackgroundClip: 'text', backgroundClip: 'text', WebkitTextFillColor: 'transparent', color: 'transparent' }}>フクエス</span>
      </span>
    </LogoHomeLink>
  );
}
