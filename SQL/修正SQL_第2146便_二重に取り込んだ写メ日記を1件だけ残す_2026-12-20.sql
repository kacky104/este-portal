-- 修正SQL_第2146便: 駅ちかから二重に取り込まれた写メ日記を、1件だけ残して消す（2026-12-20・アロマメイ様・カッキーさん）
--
-- ★ 流す場所: Supabase「kacky104's Project」→ SQL Editor。
-- ★★ 第2146便のデプロイが終わって【から】流す（先に消しても、20分後の巡回でまた増える）。
-- ★ 消すのは「同じお店・同じセラピスト・同じ投稿日時・同じタイトル・同じ本文」で、駅ちかから取り込んだ記録がある組の、余りだけ。
--   残すのは【取り込みの記録が指している1件】。写真のファイルは1つを共有しているので、ここでは消さない。
-- ★ 1つずつ流す（① を見てから ②）。

-- ① 見るだけ（お店ごとに、何組・何件消えるか）
with g as (
  select p.id, p.salon_id, p.therapist_id,
         count(*) over w as n,
         bool_or(i.diary_post_id is not null) over w as has_import,
         row_number() over (partition by p.salon_id, p.therapist_id, p.created_at, coalesce(p.title, ''), coalesce(p.content, '')
                            order by (i.diary_post_id is not null) desc, p.id) as rn
    from public.diary_posts p
    left join (select distinct diary_post_id from public.salon_diary_imports where diary_post_id is not null) i on i.diary_post_id = p.id
  window w as (partition by p.salon_id, p.therapist_id, p.created_at, coalesce(p.title, ''), coalesce(p.content, ''))
)
select s.name as お店,
       count(*) filter (where g.rn = 1) as 日記の数,
       count(*) filter (where g.rn > 1) as 消える件数,
       (select count(*) from public.diary_goods dg where dg.diary_id in (select x.id from g x where x.n > 1 and x.has_import and x.rn > 1 and x.salon_id = g.salon_id)) as 消える分のグッド,
       (select count(*) from public.diary_post_sent ds where ds.diary_id in (select x.id from g x where x.n > 1 and x.has_import and x.rn > 1 and x.salon_id = g.salon_id)) as ほかのサイトへ送った記録
  from g join public.salons s on s.id = g.salon_id
 where g.n > 1 and g.has_import
 group by s.name, g.salon_id
 order by 3 desc;

-- ② 消す（① の「消える件数」の合計と同じ数が出れば成功。もう一度 ① を流して0行なら完了）
with g as (
  select p.id,
         count(*) over w as n,
         bool_or(i.diary_post_id is not null) over w as has_import,
         row_number() over (partition by p.salon_id, p.therapist_id, p.created_at, coalesce(p.title, ''), coalesce(p.content, '')
                            order by (i.diary_post_id is not null) desc, p.id) as rn
    from public.diary_posts p
    left join (select distinct diary_post_id from public.salon_diary_imports where diary_post_id is not null) i on i.diary_post_id = p.id
  window w as (partition by p.salon_id, p.therapist_id, p.created_at, coalesce(p.title, ''), coalesce(p.content, ''))
), d as (
  delete from public.diary_posts p using g
   where p.id = g.id and g.n > 1 and g.has_import and g.rn > 1
  returning p.id
)
select count(*) as 消した件数 from d;
