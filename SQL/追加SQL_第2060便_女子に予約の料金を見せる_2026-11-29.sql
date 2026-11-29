-- 第2060便（2026-11-29・ラビリンス様のご要望）: 女子のページ（/cast）の予約に、料金の内訳と合計を見せる設定
--   crm_settings.cast_price_enabled … true のお店だけ、/cast の予約のポップアップに
--   コース・指名・延長・オプション・割引の金額と「お客様から受け取る額」を出す。既定は false（今までどおり見せない）。
--   ★ 何度流しても同じ結果（if not exists）。★ 流す前でも画面は今までどおり動く（列が無いときは OFF 扱い）。
--   ★ 流すプロジェクト: kacky104's Project（フクエス）

alter table public.crm_settings
  add column if not exists cast_price_enabled boolean not null default false;

-- 確かめ（1行返る・cast_price_enabled の列がある）
select column_name, data_type, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'crm_settings' and column_name = 'cast_price_enabled';
