-- 第2290便（2027-01-02・カッキーさん）: お店のフクエックスは、マイページの「開設する」ボタンだけから作る形にした。
--   店舗情報の「fukuX URL」（salons.fukux_url）は、開設のとき自動で入り、手では入力できなくなった。
--   この SQL は、【すでに開設済みのお店】の fukuX URL を、同じ形（https://fukues.com/x/u/ID）にそろえるためのもの（1回だけ）。
-- ★ 新しい表・決まりは足さない。変えるのは salons.fukux_url だけ。
-- ★ 対象：オーナーと同じログインに、お店のアカウント（kind = shop・利用停止でない）があり、有料プラン（standard）のお店。
-- ★ PUSH との順番は問わない（流さなくても、新しく開設するお店には自動で入る。流すと、前からのお店のリンクもそろう）。
-- ★ 2つに分けて実行してください。まず①で今の様子を見て、良ければ②を流す。
-- ★ Supabase の「kacky104's Project」の SQL Editor で実行してください。

-- ① 今の様子（読むだけ）。「新しい値」と「今の値」がちがう行が、②で変わるお店。
--    いちばん下の「手で入れた URL だけがあるお店」は、アカウントがつながっていないお店（②では変えない）。
select s.id, s.name, s.listing_plan, s.fukux_url as "今の値",
       'https://fukues.com/x/u/' || x.handle as "新しい値",
       (s.fukux_url is distinct from 'https://fukues.com/x/u/' || x.handle) as "変わる"
  from public.salons s
  join public.x_profiles x on x.auth_user_id = s.owner_id and x.kind = 'shop' and x.status <> 'rejected'
 where s.listing_plan = 'standard'
 order by s.id;

select s.id, s.name, s.listing_plan, s.fukux_url as "手で入れた URL だけがあるお店"
  from public.salons s
 where coalesce(btrim(s.fukux_url), '') <> ''
   and not exists (select 1 from public.x_profiles x where x.auth_user_id = s.owner_id and x.kind = 'shop')
 order by s.id;

-- ② そろえる（①を見て良ければ、下の6行の「-- 」を外して実行）。結果の行数＝変わったお店の数。
-- update public.salons s
--    set fukux_url = 'https://fukues.com/x/u/' || x.handle
--   from public.x_profiles x
--  where x.auth_user_id = s.owner_id and x.kind = 'shop' and x.status <> 'rejected'
--    and s.listing_plan = 'standard'
--    and s.fukux_url is distinct from 'https://fukues.com/x/u/' || x.handle;
