-- 追加SQL_第2142便: 運営スタッフの名簿と、お店に入った記録（2026-12-20・カッキーさん）
--
-- ★ 流す場所: Supabase「kacky104's Project」→ SQL Editor。★ コードを PUSH する【前】に流す。
-- ★ 足すだけ。今ある表・データ・権限は1つも変えない（消さない・置き換えない）。
--   流しただけでは何も変わらない（名簿が空のあいだは、だれも新しい権限を持たない）。
--
-- 何のため
--   運営の手伝いをする人が、自分のアカウントで /staff に入り、契約店の CRM（次にコネックエフ）を操作できるようにする。
--   運営本人（ADMIN_UUID）の権限はそのまま。スタッフを止めるときは is_active を false にする（/admin のボタン）＝すぐ効く。

begin;

-- ── 1. 名簿 ──
create table if not exists public.ops_staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 40),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  stopped_at timestamptz
);
alter table public.ops_staff enable row level security;   -- ★ ポリシーは作らない＝ブラウザからは読めない・書けない
revoke all on public.ops_staff from anon, authenticated;
grant select, insert, update, delete on public.ops_staff to service_role;

-- ── 2. いつ・だれが・どの店に入ったか ──
--   ★ 名簿から消しても記録は残す（user_id に外部キーを付けない・名前も写しておく）
create table if not exists public.ops_staff_logs (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  staff_name text not null,
  salon_id   bigint not null,
  service    text not null check (service in ('crm', 'conecf', 'mypage')),
  -- ★ CRM の「データの取り扱い」§4（担当者が見るのは、障害の調査とお店から頼まれたときだけ）に合わせ、入る理由を必ず残す
  reason     text not null check (reason in ('request', 'trouble')),
  memo       text not null default '' check (char_length(memo) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists ops_staff_logs_created_idx on public.ops_staff_logs (created_at desc);
alter table public.ops_staff_logs enable row level security;
revoke all on public.ops_staff_logs from anon, authenticated;
grant select, insert on public.ops_staff_logs to service_role;

-- ── 3. 「いまログインしている人は、動いているスタッフか」 ──
create or replace function public.is_ops_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.ops_staff s
    where s.user_id = auth.uid() and s.is_active
  );
$$;
revoke all on function public.is_ops_staff() from public, anon;
grant execute on function public.is_ops_staff() to authenticated, service_role;

-- ── 4. CRM の着信の印（着信ポップをすぐ出すため・読むだけ） ──
drop policy if exists crm_cti_marks_select_staff on public.crm_cti_marks;
create policy crm_cti_marks_select_staff on public.crm_cti_marks
  for select to authenticated using (public.is_ops_staff());

-- ── 5. /moderation の仕事（書類・求人）。口コミ審査と請求書はサーバー側で見るので、ここには無い ──
drop policy if exists ops_staff_all_admin_documents on public.admin_documents;
create policy ops_staff_all_admin_documents on public.admin_documents
  for all to authenticated using (public.is_ops_staff()) with check (public.is_ops_staff());

drop policy if exists ops_staff_select_admin_documents on storage.objects;
create policy ops_staff_select_admin_documents on storage.objects
  for select to authenticated using (bucket_id = 'admin-documents' and public.is_ops_staff());
drop policy if exists ops_staff_insert_documents_jobs on storage.objects;
create policy ops_staff_insert_documents_jobs on storage.objects
  for insert to authenticated with check (bucket_id in ('admin-documents', 'job-hero-images') and public.is_ops_staff());
drop policy if exists ops_staff_update_documents_jobs on storage.objects;
create policy ops_staff_update_documents_jobs on storage.objects
  for update to authenticated using (bucket_id in ('admin-documents', 'job-hero-images') and public.is_ops_staff())
  with check (bucket_id in ('admin-documents', 'job-hero-images') and public.is_ops_staff());
drop policy if exists ops_staff_delete_documents_jobs on storage.objects;
create policy ops_staff_delete_documents_jobs on storage.objects
  for delete to authenticated using (bucket_id in ('admin-documents', 'job-hero-images') and public.is_ops_staff());

drop policy if exists ops_staff_all_salon_jobs on public.salon_jobs;
create policy ops_staff_all_salon_jobs on public.salon_jobs
  for all to authenticated using (public.is_ops_staff()) with check (public.is_ops_staff());

commit;

-- ── 確認（8行出れば OK） ──
select schemaname, tablename, policyname from pg_policies
where policyname like 'ops_staff%' or policyname = 'crm_cti_marks_select_staff'
union all
select 'public', 'function', proname from pg_proc where proname = 'is_ops_staff'
order by 1, 2, 3;

-- ── 元に戻すとき（コードを戻してから） ──
-- drop policy if exists crm_cti_marks_select_staff on public.crm_cti_marks;
-- drop policy if exists ops_staff_all_admin_documents on public.admin_documents;
-- drop policy if exists ops_staff_all_salon_jobs on public.salon_jobs;
-- drop policy if exists ops_staff_select_admin_documents on storage.objects;
-- drop policy if exists ops_staff_insert_documents_jobs on storage.objects;
-- drop policy if exists ops_staff_update_documents_jobs on storage.objects;
-- drop policy if exists ops_staff_delete_documents_jobs on storage.objects;
-- drop function if exists public.is_ops_staff();
-- drop table if exists public.ops_staff_logs;
-- drop table if exists public.ops_staff;
