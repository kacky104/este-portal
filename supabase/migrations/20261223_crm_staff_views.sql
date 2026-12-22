-- 第2183便（2026-12-23・カッキーさん／アロマメイ様のご要望）: フクエスCRM「スタッフ用ページ（部屋の空き状況）」
--
-- ★ 表を1つ足す: crm_staff_views（スタッフ用ページの専用アドレスの鍵・店ごとに1行）
--   ・タオルや備品を補充するスタッフさんが、ログインなしで「部屋の空き状況」だけを見るページの鍵。
--   ・お店が設定で「作る」と1行できる。「作り直す」と token が変わる（前のアドレスは開けない）。「止める」と行が消える。
-- ★ 読み書きは service_role だけ（RLS を有効にして、ポリシーは作らない＝店舗様・お客様の権限では読めない）。
-- ★ 今ある表・データには触らない。何度流しても同じ結果。
-- ★ 先にこの SQL を流してから第2183便を push してください。
--   （流す前に push しても CRM は壊れない: 設定の「スタッフ用ページ」に「準備中」と出るだけ）

create table if not exists public.crm_staff_views (
  salon_id   integer     primary key references public.salons(id) on delete cascade,
  token      text        not null unique,
  created_at timestamptz not null default now()
);
comment on table public.crm_staff_views is 'フクエスCRM スタッフ用ページ（部屋の空き状況）の専用アドレスの鍵（第2183便）';

alter table public.crm_staff_views enable row level security;
revoke all on public.crm_staff_views from anon, authenticated;

-- 確認（「表がある 1」「RLS が有効 true」「今の行の数 0」と出れば OK）
select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'crm_staff_views') as "表がある",
  (select relrowsecurity from pg_class where oid = 'public.crm_staff_views'::regclass) as "RLS が有効",
  (select count(*) from public.crm_staff_views) as "今の行の数";
