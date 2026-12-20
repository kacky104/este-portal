-- 追加SQL_第2162便: 運営スタッフごとに、出す項目を選べるように（2026-12-20・カッキーさん）
--
-- ★ 流す場所: Supabase「kacky104's Project」→ SQL Editor。★★ コードを PUSH する【前】に流す
--   （先に PUSH すると、流すまでのあいだスタッフ全員が入れなくなる。店舗様には影響しない）。
-- ★ 流しただけでは何も変わらない（今いるスタッフは、今までどおり全部使える）。何度流しても同じ。
-- ★ 変えるのは運営スタッフの決まりだけ。店舗様・運営本人・審査スタッフの決まりには触らない。
-- ★ 第2142・2143・2145・2156便の SQL をあとから流し直したときは、これも流し直す。

begin;

-- ── 1. 名簿に「出さない項目」を足す（空＝全部出す） ──
alter table public.ops_staff add column if not exists hidden_items text[] not null default '{}';
alter table public.ops_staff drop constraint if exists ops_staff_hidden_items_check;
alter table public.ops_staff add constraint ops_staff_hidden_items_check
  check (hidden_items <@ array['mypage', 'crm', 'conecf', 'reviews', 'jobs', 'billing']::text[]);

-- ── 2. 「いまログインしているスタッフが、この項目を使ってよいか」 ──
create or replace function public.ops_staff_can(p_item text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.ops_staff s
     where s.user_id = auth.uid() and s.is_active
       and not (p_item = any (s.hidden_items))
  );
$$;
revoke all on function public.ops_staff_can(text) from public, anon;
grant execute on function public.ops_staff_can(text) to authenticated, service_role;

-- ── 3. 入っている店の判定に「出さない項目」を足す（12時間以内に入っていても、外したらすぐ効く） ──
create or replace function public.ops_staff_may_operate(p_salon_id bigint, p_service text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.ops_staff s
      join public.ops_staff_logs l on l.user_id = s.user_id
     where s.user_id = auth.uid()
       and s.is_active
       and l.salon_id = p_salon_id
       and l.service = p_service
       and not (l.service = any (s.hidden_items))
       and l.created_at >= now() - interval '12 hours'
  );
$$;
revoke all on function public.ops_staff_may_operate(bigint, text) from public, anon;
grant execute on function public.ops_staff_may_operate(bigint, text) to authenticated, service_role;

create or replace function public.ops_staff_entered_salon_ids(p_services text[])
returns setof bigint
language sql
stable
security definer
set search_path = ''
as $$
  select distinct l.salon_id::bigint
    from public.ops_staff s
    join public.ops_staff_logs l on l.user_id = s.user_id
   where s.user_id = auth.uid()
     and s.is_active
     and l.service = any (p_services)
     and not (l.service = any (s.hidden_items))
     and l.created_at >= now() - interval '12 hours';
$$;
revoke all on function public.ops_staff_entered_salon_ids(text[]) from public, anon;
grant execute on function public.ops_staff_entered_salon_ids(text[]) to authenticated, service_role;

-- ── 4. CRM の着信の印・求人・求人の画像 ──
drop policy if exists crm_cti_marks_select_staff on public.crm_cti_marks;
create policy crm_cti_marks_select_staff on public.crm_cti_marks
  for select to authenticated using (public.ops_staff_can('crm'));

drop policy if exists ops_staff_all_salon_jobs on public.salon_jobs;
create policy ops_staff_all_salon_jobs on public.salon_jobs
  for all to authenticated using (public.ops_staff_can('jobs')) with check (public.ops_staff_can('jobs'));

drop policy if exists ops_staff_insert_jobs on storage.objects;
create policy ops_staff_insert_jobs on storage.objects
  for insert to authenticated with check (bucket_id = 'job-hero-images' and public.ops_staff_can('jobs'));
drop policy if exists ops_staff_update_jobs on storage.objects;
create policy ops_staff_update_jobs on storage.objects
  for update to authenticated using (bucket_id = 'job-hero-images' and public.ops_staff_can('jobs'))
  with check (bucket_id = 'job-hero-images' and public.ops_staff_can('jobs'));
drop policy if exists ops_staff_delete_jobs on storage.objects;
create policy ops_staff_delete_jobs on storage.objects
  for delete to authenticated using (bucket_id = 'job-hero-images' and public.ops_staff_can('jobs'));

commit;

-- ── 確認（1・3・5 なら OK） ──
select 1 as no, '名簿の列（1 なら OK）' as item, count(*) as cnt
from information_schema.columns where table_schema = 'public' and table_name = 'ops_staff' and column_name = 'hidden_items'
union all
select 2, '関数（3 なら OK）', count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and (p.proname = 'ops_staff_can' or (p.proname in ('ops_staff_may_operate', 'ops_staff_entered_salon_ids') and p.prosrc like '%hidden_items%'))
union all
select 3, '項目ごとに見る決まり（5 なら OK）', count(*) from pg_policies
where policyname in ('crm_cti_marks_select_staff', 'ops_staff_all_salon_jobs', 'ops_staff_insert_jobs', 'ops_staff_update_jobs', 'ops_staff_delete_jobs')
  and coalesce(qual, '') || coalesce(with_check, '') like '%ops_staff_can%'
order by no;
