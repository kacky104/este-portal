-- 追加SQL_第2167便: 運営からのお知らせに「出す先」と「札」を足す（2026-12-21・カッキーさん）
--
-- ★ 流す場所: Supabase「kacky104's Project」→ SQL Editor。★★ コードを PUSH する【前】に流す
--   （先に PUSH すると、流すまでのあいだ、フクエスのマイページのお知らせが出なくなる。列が無くて読めないため）。
-- ★ 足すだけ。今ある行は audience='fukues'・kind='info'（＝今までどおりマイページだけに出る）。何度流しても同じ。
--
--   audience … どこに出すか。fukues（フクエスのマイページ）／conecf（コネックエフのホーム）／both（両方）
--   kind     … 札。info（お知らせ）／fix（修正）／feature（新機能）／trouble（障害）／maintenance（メンテナンス）
--
-- ★ 決まり（RLS）は変えない。コネックエフはサーバーから読む（service role・ログインしている方だけ）。

begin;

alter table public.ops_notices add column if not exists audience text not null default 'fukues';
alter table public.ops_notices add column if not exists kind text not null default 'info';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ops_notices_audience_check') then
    alter table public.ops_notices
      add constraint ops_notices_audience_check check (audience in ('fukues', 'conecf', 'both'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ops_notices_kind_check') then
    alter table public.ops_notices
      add constraint ops_notices_kind_check check (kind in ('info', 'fix', 'feature', 'trouble', 'maintenance'));
  end if;
end $$;

commit;

-- 確認: 今ある行が、出す先・札ごとに何件か（ふつうは fukues・info に全部）
select audience, kind, count(*) as 件数
from public.ops_notices
group by audience, kind
order by audience, kind;
