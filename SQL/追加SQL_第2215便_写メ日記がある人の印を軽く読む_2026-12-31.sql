-- 追加SQL 第2215便（2026-12-31）写メ日記がある人の印を軽く読む
-- ★ 流す先はフクエスの DB（kacky104's Project・efjrpano…）。aisal-portal ではない。
-- ★ 表もデータも変えない。関数を1つ足すだけ。何度流しても同じ結果。
-- ★ 先に PUSH しても、あとで PUSH しても大丈夫（関数が無いあいだは、今までの読み方で動く）。
--
-- 何をするか:
--   セラピストの id の並びを渡すと、写メ日記が1件でもある人の id だけを返す。
--   これまでは印のためだけに、その店の写メ日記の行を全部読んでいた（アロマメイ様で約1,150行）。
--   1人につき索引（diary_posts の therapist_id）を1回引くだけになる。
--
-- 権限: 呼ぶ人の権限のまま読む（security invoker）。見える日記の範囲は今までと同じ。

create or replace function public.therapists_with_diary(p_ids bigint[])
returns setof bigint
language sql
stable
set search_path = public
as $$
  select t.id
    from unnest(p_ids[1:2000]) as t(id)
   where exists (select 1 from public.diary_posts d where d.therapist_id = t.id);
$$;

grant execute on function public.therapists_with_diary(bigint[]) to anon, authenticated, service_role;

-- 確認（流したあと、結果が1行出れば OK。数字は「写メ日記がある人」の人数）:
select count(*) as "写メ日記がある人"
  from public.therapists_with_diary(array(select id::bigint from public.therapists));
