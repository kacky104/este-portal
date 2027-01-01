// ★ 第2221便（2026-12-31・カッキーさん）: 全国版の見本ページ（/zenkoku）で使う、都道府県の一覧。
//   ★ 画面に出すための表だけ。DB の値（salons.area など）とは結びついていない。
//   ★ 県を開けたら href を入れる（入っている県＝「公開中」）。いまは福岡だけで、行き先は今のトップ（/）。

export type RegionKey = 'kanto' | 'kansai' | 'chubu' | 'hokkaido-tohoku' | 'kyushu' | 'chugoku-shikoku';

export type Prefecture = {
  slug: string;
  name: string; // 正式な呼び名（東京都）
  short: string; // ボタンに出す呼び名（東京）
  region: RegionKey;
  /** 公開中の県だけ：そのページのURL。 */
  href?: string;
  /** ★ 第2258便: フクエスワークで公開中の県だけ：求人ページのURL。 */
  workHref?: string;
  /** ★ 第2269便: お仕事マッチングを受け付けている県だけ：その県の入力フォームのURL。 */
  workMatchingHref?: string;
  /** ★ 第2279便: フクエックス（全国版の見本 /zenkoku/x）の絞り込みで選べる県。 */
  xOpen?: boolean;
};

// ★ 第2222便（2026-12-31・カッキーさん「エステ魂・駅ちかみたいな感じ」）: 地方ごとの写真つきパネルにした（6つ）。
//   写真は公式HPのテンプレート用に自分たちで用意してあるもの（public/hp-*）を使う。
// ★ 第2266便（2027-01-01・カッキーさん）: フクエスワーク全国版用の写真（求人向けの清楚な6枚・ChatGPT で作成）。
//   workPos は切り抜きの位置（横% 縦%）。PC は横長・スマホは正方形に近く切られるので、顔が入るよう1枚ずつ合わせてある。
export const REGIONS: { key: RegionKey; label: string; image: string; workImage: string; workPos: string }[] = [
  { key: 'kanto', label: '関東', image: '/hp-c/hero-sp-purple.webp', workImage: '/work-region/kanto.webp', workPos: '90% 12%' },
  { key: 'kansai', label: '関西', image: '/hp-s/hero-sp-wine.webp', workImage: '/work-region/kansai.webp', workPos: '18% 0%' },
  { key: 'chubu', label: '中部', image: '/hp-b/hero-sp-green.webp', workImage: '/work-region/chubu.webp', workPos: '50% 0%' },
  { key: 'hokkaido-tohoku', label: '北海道・東北', image: '/hp-s/hero-sp-blue.webp', workImage: '/work-region/hokkaido-tohoku.webp', workPos: '100% 10%' },
  { key: 'kyushu', label: '九州・沖縄', image: '/hp-b/hero-sp-pink.webp', workImage: '/work-region/kyushu.webp', workPos: '10% 18%' },
  { key: 'chugoku-shikoku', label: '中国・四国', image: '/hp-c/hero-sp-yellow.webp', workImage: '/work-region/chugoku-shikoku.webp', workPos: '76% 3%' },
];

export const PREFECTURES: Prefecture[] = [
  { slug: 'hokkaido', name: '北海道', short: '北海道', region: 'hokkaido-tohoku' },
  { slug: 'aomori', name: '青森県', short: '青森', region: 'hokkaido-tohoku' },
  { slug: 'iwate', name: '岩手県', short: '岩手', region: 'hokkaido-tohoku' },
  { slug: 'miyagi', name: '宮城県', short: '宮城', region: 'hokkaido-tohoku' },
  { slug: 'akita', name: '秋田県', short: '秋田', region: 'hokkaido-tohoku' },
  { slug: 'yamagata', name: '山形県', short: '山形', region: 'hokkaido-tohoku' },
  { slug: 'fukushima', name: '福島県', short: '福島', region: 'hokkaido-tohoku' },
  { slug: 'tokyo', name: '東京都', short: '東京', region: 'kanto' },
  { slug: 'kanagawa', name: '神奈川県', short: '神奈川', region: 'kanto' },
  { slug: 'saitama', name: '埼玉県', short: '埼玉', region: 'kanto' },
  { slug: 'chiba', name: '千葉県', short: '千葉', region: 'kanto' },
  { slug: 'ibaraki', name: '茨城県', short: '茨城', region: 'kanto' },
  { slug: 'tochigi', name: '栃木県', short: '栃木', region: 'kanto' },
  { slug: 'gunma', name: '群馬県', short: '群馬', region: 'kanto' },
  { slug: 'aichi', name: '愛知県', short: '愛知', region: 'chubu' },
  { slug: 'niigata', name: '新潟県', short: '新潟', region: 'chubu' },
  { slug: 'toyama', name: '富山県', short: '富山', region: 'chubu' },
  { slug: 'ishikawa', name: '石川県', short: '石川', region: 'chubu' },
  { slug: 'fukui', name: '福井県', short: '福井', region: 'chubu' },
  { slug: 'yamanashi', name: '山梨県', short: '山梨', region: 'chubu' },
  { slug: 'nagano', name: '長野県', short: '長野', region: 'chubu' },
  { slug: 'gifu', name: '岐阜県', short: '岐阜', region: 'chubu' },
  { slug: 'shizuoka', name: '静岡県', short: '静岡', region: 'chubu' },
  { slug: 'mie', name: '三重県', short: '三重', region: 'chubu' },
  { slug: 'osaka', name: '大阪府', short: '大阪', region: 'kansai' },
  { slug: 'kyoto', name: '京都府', short: '京都', region: 'kansai' },
  { slug: 'hyogo', name: '兵庫県', short: '兵庫', region: 'kansai' },
  { slug: 'shiga', name: '滋賀県', short: '滋賀', region: 'kansai' },
  { slug: 'nara', name: '奈良県', short: '奈良', region: 'kansai' },
  { slug: 'wakayama', name: '和歌山県', short: '和歌山', region: 'kansai' },
  { slug: 'tottori', name: '鳥取県', short: '鳥取', region: 'chugoku-shikoku' },
  { slug: 'shimane', name: '島根県', short: '島根', region: 'chugoku-shikoku' },
  { slug: 'okayama', name: '岡山県', short: '岡山', region: 'chugoku-shikoku' },
  { slug: 'hiroshima', name: '広島県', short: '広島', region: 'chugoku-shikoku' },
  { slug: 'yamaguchi', name: '山口県', short: '山口', region: 'chugoku-shikoku' },
  { slug: 'tokushima', name: '徳島県', short: '徳島', region: 'chugoku-shikoku' },
  { slug: 'kagawa', name: '香川県', short: '香川', region: 'chugoku-shikoku' },
  { slug: 'ehime', name: '愛媛県', short: '愛媛', region: 'chugoku-shikoku' },
  { slug: 'kochi', name: '高知県', short: '高知', region: 'chugoku-shikoku' },
  { slug: 'fukuoka', name: '福岡県', short: '福岡', region: 'kyushu', href: '/', workHref: '/jobs', workMatchingHref: '/jobs/matching#form', xOpen: true },
  { slug: 'saga', name: '佐賀県', short: '佐賀', region: 'kyushu' },
  { slug: 'nagasaki', name: '長崎県', short: '長崎', region: 'kyushu' },
  { slug: 'kumamoto', name: '熊本県', short: '熊本', region: 'kyushu' },
  { slug: 'oita', name: '大分県', short: '大分', region: 'kyushu' },
  { slug: 'miyazaki', name: '宮崎県', short: '宮崎', region: 'kyushu' },
  { slug: 'kagoshima', name: '鹿児島県', short: '鹿児島', region: 'kyushu' },
  { slug: 'okinawa', name: '沖縄県', short: '沖縄', region: 'kyushu' },
];

export function prefectureHref(p: Prefecture): string {
  return p.href ?? `/zenkoku/${p.slug}`;
}
