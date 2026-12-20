-- 追加SQL_第2148便: お店の画像・TOP の画像の保管庫を、持ち主だけが入れる・消せるように（2026-12-20・カッキーさん）
--
-- ★ 流す場所: Supabase「kacky104's Project」→ SQL Editor。★ コードの変更は無い（PUSH と前後してよい）。何度流しても同じ。
-- ★ 第2145便の SQL のあとに流す（運営スタッフの決まり ops_staff_… には触らない）。
--
-- 何のため
--   2026-06-16 の決まりは「ログインしていれば誰でも、入れる・消せる」だった。会員登録した人が、道具を使えばよその店の画像を消せてしまう。
--   ① salon-images  … 運営か、その店の持ち主だけ（ファイルの名前の頭＝「店の番号/…」「free/店の番号/…」で見分ける）
--   ② header-slider … 運営だけ（TOP 最上部・見出しなど、/admin からしか使っていない）
--   ③ featured-salon-images … 運営だけ（TOP のおすすめ枠。/admin からしか使っていない）
--   ★ 見るのは今までどおり誰でも。サーバーからの保存（コネックエフ・自動の流れ）も今までどおり（service_role は決まりの外）。
--
-- ★ 流したあと: 見本店のマイページで、店舗画像を1枚入れて消せることを見る。できなければ、いちばん下の【戻すとき】を流す。

begin;

create or replace function public.owns_salon_image(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    auth.uid() = '63aca737-b399-4fb2-bf92-8a3816955d69'::uuid   -- 運営
    or exists (
      select 1
        from public.salons s
       where s.owner_id = auth.uid()
         and s.id::text = substring(object_name from '^(?:free/)?([1-9][0-9]{0,11})/')
    );
$$;
comment on function public.owns_salon_image(text) is
  'salon-images のファイル名（店の番号/… ・ free/店の番号/…）の店が、呼んだ人の店か（第2148便）。保管庫の決まりから呼ぶ。運営は常に true。';
revoke all on function public.owns_salon_image(text) from public, anon;
grant execute on function public.owns_salon_image(text) to authenticated, service_role;

-- ① お店の画像
drop policy if exists salon_images_storage_insert on storage.objects;
create policy salon_images_storage_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'salon-images' and public.owns_salon_image(name));
drop policy if exists salon_images_storage_delete on storage.objects;
create policy salon_images_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'salon-images' and public.owns_salon_image(name));

-- ② TOP の画像
drop policy if exists header_slider_storage_insert on storage.objects;
create policy header_slider_storage_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'header-slider' and auth.uid() = '63aca737-b399-4fb2-bf92-8a3816955d69'::uuid);
drop policy if exists header_slider_storage_delete on storage.objects;
create policy header_slider_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'header-slider' and auth.uid() = '63aca737-b399-4fb2-bf92-8a3816955d69'::uuid);

-- ③ TOP のおすすめ枠の画像
drop policy if exists featured_salon_images_insert on storage.objects;
create policy featured_salon_images_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'featured-salon-images' and auth.uid() = '63aca737-b399-4fb2-bf92-8a3816955d69'::uuid);
drop policy if exists featured_salon_images_update on storage.objects;
create policy featured_salon_images_update on storage.objects
  for update to authenticated
  using (bucket_id = 'featured-salon-images' and auth.uid() = '63aca737-b399-4fb2-bf92-8a3816955d69'::uuid)
  with check (bucket_id = 'featured-salon-images' and auth.uid() = '63aca737-b399-4fb2-bf92-8a3816955d69'::uuid);
drop policy if exists featured_salon_images_delete on storage.objects;
create policy featured_salon_images_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'featured-salon-images' and auth.uid() = '63aca737-b399-4fb2-bf92-8a3816955d69'::uuid);

commit;

-- ── 確認（「直した決まり」が 7。「まだ緩い」の行が1つも出なければ完了。出たら、そのまま見せてください） ──
select '直した決まり' as 種類, count(*)::text as 内容
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and policyname in ('salon_images_storage_insert', 'salon_images_storage_delete', 'header_slider_storage_insert', 'header_slider_storage_delete',
                      'featured_salon_images_insert', 'featured_salon_images_update', 'featured_salon_images_delete')
   and coalesce(with_check, qual) ~ '(owns_salon_image|63aca737)'
union all
select 'まだ緩い', policyname || ' / ' || cmd || ' / ' || coalesce(with_check, qual, '（条件なし）')
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
   and regexp_replace(coalesce(with_check, '') || coalesce(qual, ''), 'uid\(\) IS NOT NULL', '', 'g') !~ '(uid\(\)|owns_|ops_staff|is_salon_owner_by_path)';

-- ── 戻すとき（元の「ログインしていれば誰でも」に戻る） ──
-- begin;
-- drop policy if exists salon_images_storage_insert on storage.objects;
-- create policy salon_images_storage_insert on storage.objects for insert with check (bucket_id = 'salon-images' and auth.role() = 'authenticated');
-- drop policy if exists salon_images_storage_delete on storage.objects;
-- create policy salon_images_storage_delete on storage.objects for delete using (bucket_id = 'salon-images' and auth.role() = 'authenticated');
-- drop policy if exists header_slider_storage_insert on storage.objects;
-- create policy header_slider_storage_insert on storage.objects for insert with check (bucket_id = 'header-slider' and auth.role() = 'authenticated');
-- drop policy if exists header_slider_storage_delete on storage.objects;
-- create policy header_slider_storage_delete on storage.objects for delete using (bucket_id = 'header-slider' and auth.role() = 'authenticated');
-- drop policy if exists featured_salon_images_insert on storage.objects;
-- create policy featured_salon_images_insert on storage.objects for insert with check (bucket_id = 'featured-salon-images' and auth.uid() is not null);
-- drop policy if exists featured_salon_images_update on storage.objects;
-- create policy featured_salon_images_update on storage.objects for update using (bucket_id = 'featured-salon-images' and auth.uid() is not null);
-- drop policy if exists featured_salon_images_delete on storage.objects;
-- create policy featured_salon_images_delete on storage.objects for delete using (bucket_id = 'featured-salon-images' and auth.uid() is not null);
-- commit;
