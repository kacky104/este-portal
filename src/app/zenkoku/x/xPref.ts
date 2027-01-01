import type { XKind } from '@/app/x/xProfile';

// ★ 第2279便（2027-01-01・カッキーさん）: フクエックス全国版の見本（/zenkoku/x）で使う、都道府県の印。
//   ★ いまは決め打ち：お店とセラピストのアカウントは全部「福岡」（フクエスに載っているのが福岡のお店だけのため）。
//     2県目を開けるときに、お店の都道府県を読む形に変える（セラピストは所属しているお店の都道府県）。
//   ★ 一般会員と運営のアカウントには印を付けない（会員はどの都道府県の人か分からない＝総会員数を県で分けないのと同じ考え）。
export const X_SAMPLE_PREF_SHORT = '福岡';

export function prefShortOfKind(kind: XKind): string | null {
  return kind === 'shop' || kind === 'therapist' ? X_SAMPLE_PREF_SHORT : null;
}
