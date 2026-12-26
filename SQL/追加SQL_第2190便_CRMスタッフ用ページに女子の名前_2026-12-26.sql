-- 第2190便（2026-12-26・カッキーさん／アロマメイ様のご要望）: フクエスCRM スタッフ用ページに「女子の名前を出す」
--
-- ★ 流す先はフクエスの DB（Supabase の上の名前が「kacky104's Project」・アドレスの番号が efjrpano…）。aisal-portal ではありません。
-- ★ crm_staff_views に1列足す: show_names（そのお店のスタッフ用ページに、女子の名前を出すか。既定は出さない）
--   ・お店が設定の「スタッフ用ページ」で☑を入れたときだけ true になる。
-- ★ 今ある行・データは変えない（今あるお店は「出さない」のまま）。何度流しても同じ結果。
-- ★ 先にこの SQL を流してから第2190便を push してください。
--   （流す前に push してもスタッフ用ページは今までどおり開く: ☑を押すと「この設定は準備中です」と出るだけ）

alter table public.crm_staff_views add column if not exists show_names boolean not null default false;
comment on column public.crm_staff_views.show_names is 'スタッフ用ページに女子の名前を出すか（第2190便・既定は出さない）';

-- 確認（「列がある 1」「出すお店の数 0」と出れば OK）
select
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'crm_staff_views' and column_name = 'show_names') as "列がある",
  (select count(*) from public.crm_staff_views where show_names) as "出すお店の数";
