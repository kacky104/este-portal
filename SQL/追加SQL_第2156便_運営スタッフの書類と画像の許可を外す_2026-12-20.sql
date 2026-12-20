-- 第2156便（2026-12-20・カッキーさん）: 運営スタッフ（ops_staff）から、書類置き場・画像フォルダの許可を外す
--
-- ★ 先に第2155便（画面から消した分）を PUSH しておく。
-- ★ 変えるのは「名簿の運営スタッフ」の許可だけ。運営本人と審査スタッフの許可、入っている書類・画像には触らない。
-- ★ 求人の画像（job-hero-images）は、今までどおりスタッフも入れられる。
-- ★ 何回流しても同じ結果になる。

begin;

-- 書類の一覧と、ファイルを読む許可を外す
drop policy if exists ops_staff_all_admin_documents on public.admin_documents;
drop policy if exists ops_staff_select_admin_documents on storage.objects;

-- 「書類＋求人の画像」だった許可を、求人の画像だけに作り直す
drop policy if exists ops_staff_insert_documents_jobs on storage.objects;
drop policy if exists ops_staff_update_documents_jobs on storage.objects;
drop policy if exists ops_staff_delete_documents_jobs on storage.objects;

drop policy if exists ops_staff_insert_jobs on storage.objects;
create policy ops_staff_insert_jobs on storage.objects
  for insert to authenticated with check (bucket_id = 'job-hero-images' and public.is_ops_staff());
drop policy if exists ops_staff_update_jobs on storage.objects;
create policy ops_staff_update_jobs on storage.objects
  for update to authenticated using (bucket_id = 'job-hero-images' and public.is_ops_staff())
  with check (bucket_id = 'job-hero-images' and public.is_ops_staff());
drop policy if exists ops_staff_delete_jobs on storage.objects;
create policy ops_staff_delete_jobs on storage.objects
  for delete to authenticated using (bucket_id = 'job-hero-images' and public.is_ops_staff());

commit;

-- ── 確認（「スタッフの書類の許可」が 0、「スタッフの求人画像の許可」が 3、「運営・審査スタッフの書類の許可」が 5 なら OK） ──
select 1 as no, 'スタッフの書類の許可（0 なら OK）' as item, count(*) as cnt
from pg_policies
where policyname like 'ops_staff%'
  and (tablename = 'admin_documents' or coalesce(qual, '') || coalesce(with_check, '') like '%admin-documents%')
union all
select 2, 'スタッフの求人画像の許可（3 なら OK）', count(*)
from pg_policies
where policyname in ('ops_staff_insert_jobs', 'ops_staff_update_jobs', 'ops_staff_delete_jobs')
union all
select 3, '運営・審査スタッフの書類の許可（5 なら OK・今までどおり）', count(*)
from pg_policies
where policyname in ('admin_all_admin_documents', 'admin_select_admin_documents', 'admin_insert_admin_documents', 'admin_update_admin_documents', 'admin_delete_admin_documents')
order by no;
