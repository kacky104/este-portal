-- 追加SQL_第2143便: 運営スタッフが、コネックエフの「お知らせ」「ワーク新着情報」「プロフィール写真」を扱えるように（2026-12-20・カッキーさん）
--
-- ★ 流す場所: Supabase「kacky104's Project」→ SQL Editor。★ コードを PUSH する【前】に流す。★ 追加SQL_第2142便 のあと。
-- ★ 足すだけ。店舗様・運営本人・一般の方の決まりは何も変えない。何度流しても同じ。
--
-- 何のため
--   この3つの画面は、ブラウザから直接 DB と画像の箱を読み書きする（ほかの画面はサーバーを通るので、SQL は要らない）。
--   ★★ スタッフなら全部の店、ではなく、【/staff で理由を選んで、12時間以内にコネックエフへ入った店】の分だけ開ける。
--     （12時間は src/app/lib/opsStaff.ts の OPS_STAFF_ENTRY_HOURS と同じ。変えるときは両方）

begin;

-- ── 1. 「いまログインしているスタッフは、この店を操作してよいか」 ──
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
       and l.created_at >= now() - interval '12 hours'
  );
$$;
revoke all on function public.ops_staff_may_operate(bigint, text) from public, anon;
grant execute on function public.ops_staff_may_operate(bigint, text) to authenticated, service_role;

-- ── 2. 画像の箱: ファイルの名前から店を割り出して、同じ判定をする ──
--   announcement-images・work-news-images … 「店の番号/…」　therapist-photos … 「セラピストの番号-…」
create or replace function public.ops_staff_may_write_image(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_bucket in ('announcement-images', 'work-news-images') and split_part(p_name, '/', 1) ~ '^[1-9][0-9]{0,11}$'
      then public.ops_staff_may_operate(split_part(p_name, '/', 1)::bigint, 'conecf')
    when p_bucket = 'therapist-photos'
      then exists (
        select 1 from public.therapists t
         where t.id::text = split_part(p_name, '-', 1)
           and public.ops_staff_may_operate(t.salon_id::bigint, 'conecf'))
    else false
  end;
$$;
revoke all on function public.ops_staff_may_write_image(text, text) from public, anon;
grant execute on function public.ops_staff_may_write_image(text, text) to authenticated, service_role;

-- ── 3. お知らせ・ワーク新着情報 ──
drop policy if exists ops_staff_entered_announcements on public.announcements;
create policy ops_staff_entered_announcements on public.announcements
  for all to authenticated
  using (public.ops_staff_may_operate(salon_id, 'conecf'))
  with check (public.ops_staff_may_operate(salon_id, 'conecf'));

drop policy if exists ops_staff_entered_work_news on public.work_news;
create policy ops_staff_entered_work_news on public.work_news
  for all to authenticated
  using (public.ops_staff_may_operate(salon_id, 'conecf'))
  with check (public.ops_staff_may_operate(salon_id, 'conecf'));

-- ── 4. 画像の箱（入れる・消す。見るのは前からだれでも） ──
drop policy if exists ops_staff_entered_images_insert on storage.objects;
create policy ops_staff_entered_images_insert on storage.objects
  for insert to authenticated
  with check (bucket_id in ('announcement-images', 'work-news-images', 'therapist-photos') and public.ops_staff_may_write_image(bucket_id, name));
drop policy if exists ops_staff_entered_images_delete on storage.objects;
create policy ops_staff_entered_images_delete on storage.objects
  for delete to authenticated
  using (bucket_id in ('announcement-images', 'work-news-images', 'therapist-photos') and public.ops_staff_may_write_image(bucket_id, name));

commit;

-- ── 確認（6行出れば OK） ──
select schemaname, tablename, policyname from pg_policies where policyname like 'ops_staff_entered%'
union all
select 'public', 'function', proname from pg_proc where proname in ('ops_staff_may_operate', 'ops_staff_may_write_image')
order by 1, 2, 3;

-- ── 元に戻すとき ──
-- drop policy if exists ops_staff_entered_announcements on public.announcements;
-- drop policy if exists ops_staff_entered_work_news on public.work_news;
-- drop policy if exists ops_staff_entered_images_insert on storage.objects;
-- drop policy if exists ops_staff_entered_images_delete on storage.objects;
-- drop function if exists public.ops_staff_may_write_image(text, text);
-- drop function if exists public.ops_staff_may_operate(bigint, text);
