// コネックエフの左サイドバーの並び（第395便・1a）。★ 判断はこの1か所。
// ★ 並びは設計メモ「コネックエフ第1弾_テーブルと画面」§5。
// ★ href は画面内のパス（'/' '/sites' …）。★ 実際のリンクは conecfHref(base, href) で作る。

export type ConecfNavKey =
  | 'home' | 'sites' | 'autoHub'
  | 'girls' | 'girlsSync' | 'castAccounts' | 'girlsSort' | 'placeholder'
  | 'schedule' | 'scheduleSync' | 'shift'
  | 'now'
  | 'diary' | 'news' | 'bump' | 'esutamaOpt' | 'zenkokuOpt' | 'ekiMovie' | 'ekiMagazine' | 'ekiRankImg' | 'announce' | 'workNews' | 'cocoa' | 'vanillaBlog' | 'job109Bump'
  | 'log' | 'matrix' | 'analytics'
  | 'guide' | 'qa' | 'contact';

// ★★ 第462便（カッキーさん）: dense＝名前が長い項目（★ サイドバーで1行に収める。★ 折り返すと読みにくい）
export type ConecfNavItem = { key: ConecfNavKey; label: string; href: string; group?: string; dense?: boolean };

// ★ 第1957便（総点検の整理）: AUTO_HUB_CHILDREN（下）に入っている項目は、サイドバーには出ない（サイト自動更新一覧の中から開く）。
//   この並びの中の位置・group は、それらの項目では表示に使われない（題名と href の置き場）。
export const CONECF_NAV: readonly ConecfNavItem[] = [
  { key: 'home',         label: 'ホーム',               href: '/' },
  { key: 'sites',        label: 'ID・パスワード登録',          href: '/sites' },
  // ★ 第1847便（カッキーさん）: ベンリーから移した各サイトの自動更新（駅ちか・エステ魂・全国エステランキング）を1つにまとめた入口。
  //   中の画面（AUTO_HUB_CHILDREN）はサイドバーには出さない。運営が ON にした項目が1つでもある店だけ（ConecfShell）
  { key: 'autoHub',      label: 'サイト自動更新一覧',     href: '/auto' },
  // ★ 第1306便: フクエスと駅ちかの上位表示（手で押す・時間帯と間隔で自動で押す）をまとめた画面
  //   ★ 第1936便（カッキーさん）: 出勤のまとまりから、サイト自動更新一覧のすぐ下へ移した
  { key: 'bump',         label: '上位表示設定',           href: '/bump' },
  { key: 'girls',        label: 'セラピスト一覧（新規登録など）', href: '/girls',         group: 'セラピスト' },
  { key: 'girlsSync',    label: 'セラピスト登録状況一覧', href: '/girls/sync' },
  // ★ 第2081便（カッキーさん・コネクト様）: セラピストページを誰が登録しているか（駅ちかの女の子マイページ一覧のような画面）
  { key: 'castAccounts', label: 'セラピストページ登録状況', href: '/cast-accounts', dense: true },
  // ★★ 第462便: 「今すぐ」の見出しはやめて、出勤のまとまりに入れた（★ 1項目だけの見出しは、並びを長くするだけ）
  // ★ 第1874便（カッキーさん）: 並び替えの上へ移した
  { key: 'now',          label: '今すぐ／即ヒメ／即セラ設定', href: '/now',           dense: true },
  // ★ 第1859便（カッキーさん・オイルクエスト様）: 写真を長押しで動かす並び替え（ベンリーの「並び替え」と同じ）
  { key: 'girlsSort',    label: '並び替え',               href: '/girls/sort' },
  // ★ 第1722便（カッキーさん）: 写真が無いセラピストに使う画像（お店の既定画像）を独立した画面に。
  //   セラピスト一覧のいちばん下（第1550便）だと、人数が多い店は気づかず設定し忘れる。
  { key: 'placeholder',  label: 'セラピスト既定画像',     href: '/girls/placeholder' },
  { key: 'schedule',     label: '出勤スケジュール',       href: '/schedule',      group: '出勤' },
  { key: 'scheduleSync', label: '出勤をサイトへ',         href: '/schedule/sync' },
  // ★ 2026-11-04: シフト管理表（セラピストの希望を確定）。SHIFT_SALON_IDS の店だけ出す（ConecfShell の shiftNav）
  { key: 'shift',        label: 'シフト希望管理表',       href: '/shift' },
  // ★ 第1799便: エステ魂の有料オプション（集客ブースト・セラピストアピールなど）。運営が ON にした店だけ（ConecfShell の esutamaOptNav）
  { key: 'esutamaOpt',   label: 'エステ魂オプション',     href: '/esutama-options' },
  // ★ 第1831便: 全国エステランキングのニュース・おすすめセラピスト。運営が ON にした店だけ（ConecfShell の zenkokuOptNav）
  { key: 'zenkokuOpt',   label: '全国エステランキング設定', href: '/zenkoku-options', dense: true },
  { key: 'diary',        label: '写メ日記転送',           href: '/diary',         group: '写メ日記・新着' },
  // ★ 第1840便: 駅ちかの動画投稿。運営が ON にした店だけ（ConecfShell の ekiMovieNav）
  { key: 'ekiMovie',     label: '駅ちか動画投稿',         href: '/ekichika-movies' },
  // ★ 第1844便: 駅ちかのプラチナムマガジン。運営が ON にした店だけ（ConecfShell の ekiMagazineNav）
  { key: 'ekiMagazine',  label: '駅ちかマガジン',         href: '/ekichika-magazines' },
  // ★ 第1846便: 駅ちかの店舗メイン／ランキングの入れ替え。運営が ON にした店だけ（ConecfShell の ekiRankImgNav）
  { key: 'ekiRankImg',   label: '駅ちかランキング画像',   href: '/ekichika-rankimgs' },
  { key: 'news',         label: '駅ちか新着情報',         href: '/news' },
  // ★ 第475便: フクエスのお知らせ（マイページのお知らせタブと同じことができる）
  { key: 'announce',     label: 'フクエスお知らせ',       href: '/announce' },
  // ★ 第1962便: フクエスワーク（求人ページ）の新着情報。マイページの新着情報と同じことができる。サイト自動更新一覧の中
  { key: 'workNews',     label: 'フクエスワーク新着情報', href: '/work-news' },
  { key: 'cocoa',        label: 'ココア店長ブログ',       href: '/cocoa' },
  // ★ 第1903便: バニラの店長ブログ。運営が ON にした店だけ（ConecfShell の vanillaBlogNav）。サイト自動更新一覧の中
  { key: 'vanillaBlog',  label: 'バニラ店長ブログ',       href: '/vanilla-blog' },
  // ★ 第2073便: はじめての風俗アルバイトの上位表示ボタン。運営が ON にした店だけ（ConecfShell の job109BumpNav）。サイト自動更新一覧の中
  { key: 'job109Bump',   label: 'はじ風 上位表示',        href: '/job109-bump' },
  { key: 'log',          label: '更新結果',               href: '/log',           group: '記録' },
  { key: 'matrix',       label: '反映の早見表',           href: '/matrix' },
  // ★ 第1792便（カッキーさん）: 公式ホームページ（フクエスサイト）のアクセス解析
  { key: 'analytics',    label: 'アクセス解析（公式HP）', href: '/analytics', dense: true },
  { key: 'guide',        label: 'はじめての方へ',         href: '/guide',         group: 'ご案内' },
  { key: 'qa',           label: 'よくあるご質問（Q&A）',   href: '/qa' },
  // ★ 第1868便（カッキーさん）: 運営へのお問い合わせ（ベンリーの「お問合せ」と同じ考え方）
  { key: 'contact',      label: '運営お問い合わせ',       href: '/contact' },
];

/** ★ 第1847便: 「サイト自動更新」の中にまとめた画面（サイドバーには出さず、開いているときは「サイト自動更新」を光らせる） */
//   ★ 第1848便: 駅ちか新着情報・ココア店長ブログも駅ちかの中へ（カッキーさん）
//   ★ 第1962便: フクエス（お知らせ・フクエスワーク新着情報）もいちばん上に（カッキーさん）。フクエスお知らせはサイドバーから一覧の中へ移した
export const AUTO_HUB_CHILDREN: readonly ConecfNavKey[] = ['announce', 'workNews', 'news', 'ekiRankImg', 'ekiMovie', 'ekiMagazine', 'cocoa', 'esutamaOpt', 'zenkokuOpt', 'vanillaBlog', 'job109Bump'];

export function conecfNavItem(key: ConecfNavKey): ConecfNavItem {
  return CONECF_NAV.find((n) => n.key === key) ?? CONECF_NAV[0];
}
