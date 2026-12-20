-- 追加SQL_第2145便: 運営スタッフが、お店のマイページを扱えるように（2026-12-20・カッキーさん）
--
-- ★ 流す場所: Supabase「kacky104's Project」→ SQL Editor。★ コードを PUSH する【前】に流す。★ 第2142便・第2143便の SQL のあと。
-- ★ 店舗様・運営本人・一般の方の決まりは何も変えない。何度流しても同じ。
--
-- 何のため
--   マイページは、ブラウザから直接 DB と画像の箱に保存する所が多い。
--   ★★ ① 【/staff で理由を選んで、12時間以内にマイページへ入った店】の分だけ開ける（ほかの店・止めた人は不可）
--   ★★ ② お店・セラピスト・写メ日記の行は、【マイページで直す項目だけ】変えられる。
--        契約・掲載プラン・表示/非表示・持ち主・セラピストの本人ログインなどは、スタッフが直接送っても DB が断る
--   ★★ ③ セラピストの削除は開けない（お店か運営本人だけ）

begin;

-- ── 1. いまログインしているスタッフが入っている店の番号 ──
--   ★ 1つの問い合わせにつき1回だけ調べる形で使う（ログイン中の会員が一覧を見るときに、1行ごとに調べて遅くならないように）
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
     and l.created_at >= now() - interval '12 hours';
$$;
revoke all on function public.ops_staff_entered_salon_ids(text[]) from public, anon;
grant execute on function public.ops_staff_entered_salon_ids(text[]) to authenticated, service_role;

-- ── 2. 直してよい項目だけを通す見張り（スタッフがブラウザから直接書くときだけ働く） ──
--   ★ current_user を見るので、security definer の関数（いいねの数・上位表示など）の中の更新は止めない。
--   ★ 名前を a0_ で始めて、ほかの見張りより先に動かす（ほかが書き換えた列を「スタッフが変えた」と数えないため）。
create or replace function public.ops_staff_guard_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_new jsonb;
  v_old jsonb;
  v_bad text;
begin
  if current_user <> 'authenticated' or not public.is_ops_staff() then
    return new;
  end if;
  v_new := to_jsonb(new);
  v_old := to_jsonb(old);
  select string_agg(k.key, ', ' order by k.key) into v_bad
    from jsonb_object_keys(v_new) as k(key)
   where v_new -> k.key is distinct from v_old -> k.key
     and not (k.key = any (tg_argv))
     and not exists (
       select 1 from pg_catalog.pg_attribute a
        where a.attrelid = tg_relid and a.attname = k.key and a.attgenerated <> '');
  if v_bad is not null then
    raise exception 'この項目は、運営スタッフは変更できません（%）', v_bad using errcode = '42501';
  end if;
  return new;
end;
$$;

-- ── 3. お店（読む・直す） ──
drop policy if exists ops_staff_mypage_salons_select on public.salons;
create policy ops_staff_mypage_salons_select on public.salons
  for select to authenticated
  using (id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))));
drop policy if exists ops_staff_mypage_salons_update on public.salons;
create policy ops_staff_mypage_salons_update on public.salons
  for update to authenticated
  using (id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))
  with check (id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))));

drop trigger if exists a0_ops_staff_columns on public.salons;
create trigger a0_ops_staff_columns
  before update on public.salons
  for each row execute function public.ops_staff_guard_columns(
    'courses', 'course_note', 'price', 'hours', 'description', 'appeal', 'catchphrase', 'phone', 'address', 'access', 'closed_days',
    'theme', 'official_url', 'fukux_url', 'line_url', 'payment_url', 'payment_cards', 'payment_methods',
    'booking_enabled', 'booking_email', 'booking_courses', 'default_interval_min',
    'popup_enabled', 'popup_image_url', 'popup_image_url2', 'popup_image_url3', 'popup_link', 'popup_link2', 'popup_link3',
    'detail_banner_enabled',
    'detail_banner_image_url', 'detail_banner_image_url2', 'detail_banner_image_url3',
    'detail_banner_image_url_sp', 'detail_banner_image_url2_sp', 'detail_banner_image_url3_sp',
    'detail_banner_link', 'detail_banner_link2', 'detail_banner_link3',
    'therapist_placeholder_url',
    'bump_auto_enabled', 'bump_auto_start_min', 'bump_auto_end_min', 'bump_auto_interval_min'
  );

-- ── 4. お店画像・クーポン・フリーページ ──
drop policy if exists ops_staff_mypage_salon_images on public.salon_images;
create policy ops_staff_mypage_salon_images on public.salon_images
  for all to authenticated
  using (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))
  with check (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))));

drop policy if exists ops_staff_mypage_coupons on public.coupons;
create policy ops_staff_mypage_coupons on public.coupons
  for all to authenticated
  using (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))
  with check (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))));

drop policy if exists ops_staff_mypage_free_pages on public.salon_free_pages;
create policy ops_staff_mypage_free_pages on public.salon_free_pages
  for all to authenticated
  using (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))
  with check (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))));

-- ── 5. お知らせ・ワーク新着情報（第2143便の決まりを、マイページから入ったときも使えるように置き換える） ──
drop policy if exists ops_staff_entered_announcements on public.announcements;
create policy ops_staff_entered_announcements on public.announcements
  for all to authenticated
  using (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['conecf', 'mypage']))))
  with check (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['conecf', 'mypage']))));

drop policy if exists ops_staff_entered_work_news on public.work_news;
create policy ops_staff_entered_work_news on public.work_news
  for all to authenticated
  using (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['conecf', 'mypage']))))
  with check (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['conecf', 'mypage']))));

-- ── 6. セラピスト（読む・足す・直す。★ 削除は無い）と出勤 ──
drop policy if exists ops_staff_mypage_therapists_select on public.therapists;
create policy ops_staff_mypage_therapists_select on public.therapists
  for select to authenticated
  using (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))));
drop policy if exists ops_staff_mypage_therapists_insert on public.therapists;
create policy ops_staff_mypage_therapists_insert on public.therapists
  for insert to authenticated
  with check (
    salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage'])))
    and user_id is null and invited_email is null);
drop policy if exists ops_staff_mypage_therapists_update on public.therapists;
create policy ops_staff_mypage_therapists_update on public.therapists
  for update to authenticated
  using (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))
  with check (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))));

drop trigger if exists a0_ops_staff_columns on public.therapists;
create trigger a0_ops_staff_columns
  before update on public.therapists
  for each row execute function public.ops_staff_guard_columns(
    'is_available_now', 'available_until',
    'profile_image_url', 'profile_images', 'age', 'body_type', 'profile_text', 'catchphrase', 'feature_badges'
  );

drop policy if exists ops_staff_mypage_schedules_select on public.therapist_schedules;
create policy ops_staff_mypage_schedules_select on public.therapist_schedules
  for select to authenticated
  using (therapist_id::bigint = any (array(
    select t.id::bigint from public.therapists t
     where t.salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))));
drop policy if exists ops_staff_mypage_schedules_insert on public.therapist_schedules;
create policy ops_staff_mypage_schedules_insert on public.therapist_schedules
  for insert to authenticated
  with check (therapist_id::bigint = any (array(
    select t.id::bigint from public.therapists t
     where t.salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))));
drop policy if exists ops_staff_mypage_schedules_update on public.therapist_schedules;
create policy ops_staff_mypage_schedules_update on public.therapist_schedules
  for update to authenticated
  using (therapist_id::bigint = any (array(
    select t.id::bigint from public.therapists t
     where t.salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))))
  with check (therapist_id::bigint = any (array(
    select t.id::bigint from public.therapists t
     where t.salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))));

-- ── 7. 写メ日記（★ お店とセラピストの組が合っているときだけ） ──
drop policy if exists ops_staff_mypage_diary_posts on public.diary_posts;
create policy ops_staff_mypage_diary_posts on public.diary_posts
  for all to authenticated
  using (salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage']))))
  with check (
    salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage'])))
    and therapist_id::bigint = any (array(
      select t.id::bigint from public.therapists t
       where t.salon_id::bigint = any (array(select public.ops_staff_entered_salon_ids(array['mypage'])))
         and t.salon_id::bigint = diary_posts.salon_id::bigint)));

drop trigger if exists a0_ops_staff_columns on public.diary_posts;
create trigger a0_ops_staff_columns
  before update on public.diary_posts
  for each row execute function public.ops_staff_guard_columns('title', 'content', 'images');

-- ── 8. 画像の箱（第2143便の判定に、マイページの分を足す） ──
--   announcement-images・work-news-images … 「店/…」　salon-images … 「店/…」と「free/店/…」
--   therapist-photos … 「セラピスト-…」　diary-images … 「セラピスト/…」
create or replace function public.ops_staff_may_write_image(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_bucket in ('announcement-images', 'work-news-images') and split_part(p_name, '/', 1) ~ '^[1-9][0-9]{0,11}$'
      then split_part(p_name, '/', 1)::bigint in (select public.ops_staff_entered_salon_ids(array['conecf', 'mypage']))
    when p_bucket = 'salon-images' and p_name ~ '^(free/)?[1-9][0-9]{0,11}/'
      then substring(p_name from '^(?:free/)?([1-9][0-9]{0,11})/')::bigint in (select public.ops_staff_entered_salon_ids(array['mypage']))
    when p_bucket = 'therapist-photos'
      then exists (
        select 1 from public.therapists t
         where t.id::text = split_part(p_name, '-', 1)
           and t.salon_id::bigint in (select public.ops_staff_entered_salon_ids(array['conecf', 'mypage'])))
    when p_bucket = 'diary-images'
      then exists (
        select 1 from public.therapists t
         where t.id::text = split_part(p_name, '/', 1)
           and t.salon_id::bigint in (select public.ops_staff_entered_salon_ids(array['mypage'])))
    else false
  end;
$$;
revoke all on function public.ops_staff_may_write_image(text, text) from public, anon;
grant execute on function public.ops_staff_may_write_image(text, text) to authenticated, service_role;

drop policy if exists ops_staff_entered_images_insert on storage.objects;
create policy ops_staff_entered_images_insert on storage.objects
  for insert to authenticated
  with check (bucket_id in ('announcement-images', 'work-news-images', 'therapist-photos', 'salon-images', 'diary-images')
              and public.ops_staff_may_write_image(bucket_id, name));
drop policy if exists ops_staff_entered_images_delete on storage.objects;
create policy ops_staff_entered_images_delete on storage.objects
  for delete to authenticated
  using (bucket_id in ('announcement-images', 'work-news-images', 'therapist-photos', 'salon-images', 'diary-images')
         and public.ops_staff_may_write_image(bucket_id, name));

commit;

-- ── 確認（「OK」の列が、決まり 16・見張り 3・関数 3 なら成功。下の「点検」は、あれば一緒に見せてください） ──
select '決まり' as 種類, count(*)::text as 内容 from pg_policies where policyname like 'ops_staff_mypage%' or policyname like 'ops_staff_entered%'
union all
select '見張り', count(*)::text from pg_trigger where tgname = 'a0_ops_staff_columns' and not tgisinternal
union all
select '関数', count(*)::text from pg_proc where proname in ('ops_staff_entered_salon_ids', 'ops_staff_guard_columns', 'ops_staff_may_write_image')
union all
select '点検 salon-images', policyname || ' / ' || cmd || ' / ' || coalesce(with_check, qual)
  from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
   and coalesce(with_check, '') || coalesce(qual, '') like '%''salon-images''%' and policyname not like 'ops_staff%';

-- ── 元に戻すとき（このあと、第2143便の SQL をもう一度流す） ──
-- drop trigger if exists a0_ops_staff_columns on public.salons;
-- drop trigger if exists a0_ops_staff_columns on public.therapists;
-- drop trigger if exists a0_ops_staff_columns on public.diary_posts;
-- drop policy if exists ops_staff_mypage_salons_select on public.salons;
-- drop policy if exists ops_staff_mypage_salons_update on public.salons;
-- drop policy if exists ops_staff_mypage_salon_images on public.salon_images;
-- drop policy if exists ops_staff_mypage_coupons on public.coupons;
-- drop policy if exists ops_staff_mypage_free_pages on public.salon_free_pages;
-- drop policy if exists ops_staff_mypage_therapists_select on public.therapists;
-- drop policy if exists ops_staff_mypage_therapists_insert on public.therapists;
-- drop policy if exists ops_staff_mypage_therapists_update on public.therapists;
-- drop policy if exists ops_staff_mypage_schedules_select on public.therapist_schedules;
-- drop policy if exists ops_staff_mypage_schedules_insert on public.therapist_schedules;
-- drop policy if exists ops_staff_mypage_schedules_update on public.therapist_schedules;
-- drop policy if exists ops_staff_mypage_diary_posts on public.diary_posts;
