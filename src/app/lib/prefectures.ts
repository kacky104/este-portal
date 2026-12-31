// ★ 第2221便（2026-12-31・カッキーさん）: 全国版の見本ページ（/zenkoku）で使う、都道府県の一覧。
//   ★ 画面に出すための表だけ。DB の値（salons.area など）とは結びついていない。
//   ★ 県を開けたら href を入れる（入っている県＝「公開中」）。いまは福岡だけで、行き先は今のトップ（/）。

export type RegionKey = 'hokkaido-tohoku' | 'kanto' | 'chubu' | 'kinki' | 'chugoku' | 'shikoku' | 'kyushu';

export type Prefecture = {
  slug: string;
  name: string; // 正式な呼び名（東京都）
  short: string; // ボタンに出す呼び名（東京）
  region: RegionKey;
  /** 日本地図の並び（PC）での位置：列・行・横に何マス・縦に何マス。4列目は九州と四国のあいだの細い海。 */
  tile: [col: number, row: number, colSpan?: number, rowSpan?: number];
  /** 公開中の県だけ：そのページのURL。 */
  href?: string;
};

export const REGIONS: { key: RegionKey; label: string; tint: string; line: string }[] = [
  { key: 'hokkaido-tohoku', label: '北海道・東北', tint: '#EAF3FB', line: '#BBD5EC' },
  { key: 'kanto', label: '関東', tint: '#EFECFA', line: '#CDC4EC' },
  { key: 'chubu', label: '中部', tint: '#E8F5EE', line: '#B7DCC7' },
  { key: 'kinki', label: '近畿', tint: '#FDF3DC', line: '#EBD39A' },
  { key: 'chugoku', label: '中国', tint: '#E6F4F4', line: '#B2D8D8' },
  { key: 'shikoku', label: '四国', tint: '#F1F5E0', line: '#CFDBA0' },
  { key: 'kyushu', label: '九州・沖縄', tint: '#FDEDF3', line: '#F3C0D3' },
];

const HT = 'hokkaido-tohoku' as const;

export const PREFECTURES: Prefecture[] = [
  { slug: 'hokkaido', name: '北海道', short: '北海道', region: HT, tile: [13, 1, 2, 2] },
  { slug: 'aomori', name: '青森県', short: '青森', region: HT, tile: [13, 3, 2] },
  { slug: 'iwate', name: '岩手県', short: '岩手', region: HT, tile: [14, 4] },
  { slug: 'miyagi', name: '宮城県', short: '宮城', region: HT, tile: [14, 5] },
  { slug: 'akita', name: '秋田県', short: '秋田', region: HT, tile: [13, 4] },
  { slug: 'yamagata', name: '山形県', short: '山形', region: HT, tile: [13, 5] },
  { slug: 'fukushima', name: '福島県', short: '福島', region: HT, tile: [13, 6, 2] },
  { slug: 'tokyo', name: '東京都', short: '東京', region: 'kanto', tile: [13, 8] },
  { slug: 'kanagawa', name: '神奈川県', short: '神奈川', region: 'kanto', tile: [12, 9, 2] },
  { slug: 'saitama', name: '埼玉県', short: '埼玉', region: 'kanto', tile: [12, 8] },
  { slug: 'chiba', name: '千葉県', short: '千葉', region: 'kanto', tile: [14, 8, 1, 2] },
  { slug: 'ibaraki', name: '茨城県', short: '茨城', region: 'kanto', tile: [14, 7] },
  { slug: 'tochigi', name: '栃木県', short: '栃木', region: 'kanto', tile: [13, 7] },
  { slug: 'gunma', name: '群馬県', short: '群馬', region: 'kanto', tile: [12, 7] },
  { slug: 'niigata', name: '新潟県', short: '新潟', region: 'chubu', tile: [11, 6, 2] },
  { slug: 'toyama', name: '富山県', short: '富山', region: 'chubu', tile: [10, 6] },
  { slug: 'ishikawa', name: '石川県', short: '石川', region: 'chubu', tile: [9, 6] },
  { slug: 'fukui', name: '福井県', short: '福井', region: 'chubu', tile: [9, 7] },
  { slug: 'yamanashi', name: '山梨県', short: '山梨', region: 'chubu', tile: [11, 8] },
  { slug: 'nagano', name: '長野県', short: '長野', region: 'chubu', tile: [11, 7] },
  { slug: 'gifu', name: '岐阜県', short: '岐阜', region: 'chubu', tile: [10, 7] },
  { slug: 'shizuoka', name: '静岡県', short: '静岡', region: 'chubu', tile: [10, 9, 2] },
  { slug: 'aichi', name: '愛知県', short: '愛知', region: 'chubu', tile: [10, 8] },
  { slug: 'mie', name: '三重県', short: '三重', region: 'kinki', tile: [9, 9] },
  { slug: 'shiga', name: '滋賀県', short: '滋賀', region: 'kinki', tile: [9, 8] },
  { slug: 'kyoto', name: '京都府', short: '京都', region: 'kinki', tile: [8, 7] },
  { slug: 'osaka', name: '大阪府', short: '大阪', region: 'kinki', tile: [8, 8] },
  { slug: 'hyogo', name: '兵庫県', short: '兵庫', region: 'kinki', tile: [7, 7, 1, 2] },
  { slug: 'nara', name: '奈良県', short: '奈良', region: 'kinki', tile: [8, 9] },
  { slug: 'wakayama', name: '和歌山県', short: '和歌山', region: 'kinki', tile: [8, 10] },
  { slug: 'tottori', name: '鳥取県', short: '鳥取', region: 'chugoku', tile: [6, 7] },
  { slug: 'shimane', name: '島根県', short: '島根', region: 'chugoku', tile: [5, 7] },
  { slug: 'okayama', name: '岡山県', short: '岡山', region: 'chugoku', tile: [6, 8] },
  { slug: 'hiroshima', name: '広島県', short: '広島', region: 'chugoku', tile: [5, 8] },
  { slug: 'yamaguchi', name: '山口県', short: '山口', region: 'chugoku', tile: [3, 7, 2, 2] },
  { slug: 'tokushima', name: '徳島県', short: '徳島', region: 'shikoku', tile: [6, 11] },
  { slug: 'kagawa', name: '香川県', short: '香川', region: 'shikoku', tile: [6, 10] },
  { slug: 'ehime', name: '愛媛県', short: '愛媛', region: 'shikoku', tile: [5, 10] },
  { slug: 'kochi', name: '高知県', short: '高知', region: 'shikoku', tile: [5, 11] },
  { slug: 'fukuoka', name: '福岡県', short: '福岡', region: 'kyushu', tile: [2, 9], href: '/' },
  { slug: 'saga', name: '佐賀県', short: '佐賀', region: 'kyushu', tile: [1, 9] },
  { slug: 'nagasaki', name: '長崎県', short: '長崎', region: 'kyushu', tile: [1, 10] },
  { slug: 'kumamoto', name: '熊本県', short: '熊本', region: 'kyushu', tile: [2, 10] },
  { slug: 'oita', name: '大分県', short: '大分', region: 'kyushu', tile: [3, 9] },
  { slug: 'miyazaki', name: '宮崎県', short: '宮崎', region: 'kyushu', tile: [3, 10] },
  { slug: 'kagoshima', name: '鹿児島県', short: '鹿児島', region: 'kyushu', tile: [2, 11, 2] },
  { slug: 'okinawa', name: '沖縄県', short: '沖縄', region: 'kyushu', tile: [1, 12] },
];

export function prefectureHref(p: Prefecture): string {
  return p.href ?? `/zenkoku/${p.slug}`;
}
