-- 第2195便（2026-12-28・カッキーさん「行を残す日数を 90日 → 30日にする をお願いします」）: 中継ジョブ（media_relay_jobs）の【行】を 30 日で消す
--
-- ★ 流す先はフクエスの DB（Supabase の上の名前が「kacky104's Project」・アドレスの番号が efjrpano…）。aisal-portal ではありません。
-- ★ 何度流しても同じ結果。コードは変えていないので、PUSH との順番は問いません。
--
-- ★ 今まで
--   行は、毎月3日 3:10 に「終わって 90 日より古いもの」をまとめて消していた（第1118便・media-audit-purge-90d）。
--   行は 約40万件。1日 約8,500件 増える。
--
-- ★ この SQL がすること
--   1. 関数 media_relay_jobs_purge_rows(p_days, p_limit) … 終わって p_days 日より古い【行】を、古い順に p_limit 件まで消す。
--        ★ 消すのは終わった行（done・failed・expired）だけ。走っている行（queued・leased・waiting）は触らない。
--        ★ 日数は 7 日より短くできない（まちがって短い数を入れても、7 日ぶんは残る）。
--   2. pg_cron の仕事 relay-rows-purge-30d … 1時間に1回（毎時47分）・5,000件ずつ。
--        30日より古い行は 約15万件の見込み → 1〜2日で無くなる。そのあとは、毎時 数百件を消すだけ（対象が無ければ何もしない）。
--        一度に全部やらない＝DB を重くしない。
--
-- ★ 変えないもの
--   ・月1回の掃除（media-audit-purge-90d）はそのまま。連携の記録（salon_media_audit）の 90 日の掃除は今までどおり。
--     その中の「中継ジョブを 90 日で消す」は、消すものが無くなるだけ（残しておいて害はない）。
--   ・中身の掃除（relay-contents-purge・第2194便）はそのまま。
--
-- ★ 終わった行は、コードでは「直前のジョブが閉じたばかりか」（数秒ぶん）しか見ていない。
--   30 日ぶん残すのは、不具合の調べもの（確認 SQL で時刻・状態・エラーを見る）のため。
-- ★ ディスクの大きさ（12GB）は縮みません。空いた場所が使い回されます。

create or replace function public.media_relay_jobs_purge_rows(p_days integer default 30, p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  cut timestamptz := now() - make_interval(days => greatest(7, coalesce(p_days, 30)));
  n integer;
begin
  delete from public.media_relay_jobs j
   using (
     select id
       from public.media_relay_jobs
      where status in ('done', 'failed', 'expired')
        and updated_at < cut
      order by updated_at
      limit greatest(1, least(coalesce(p_limit, 5000), 20000))
      for update skip locked
   ) t
   where j.id = t.id;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.media_relay_jobs_purge_rows(integer, integer) from public, anon, authenticated;

create extension if not exists pg_cron;

-- 1時間に1回（毎時47分）・5,000件ずつ。同じ名前なら上書き
select cron.schedule(
  'relay-rows-purge-30d',
  '47 * * * *',
  $$select public.media_relay_jobs_purge_rows(30, 5000);$$
);

-- 確認（「仕事がある 1」と、今の「30日より古い行」の件数が出れば OK。件数は1時間ごとに 5,000 ずつ減っていく）
select
  (select count(*) from cron.job where jobname = 'relay-rows-purge-30d') as "仕事がある",
  (select count(*) from public.media_relay_jobs
    where status in ('done','failed','expired') and updated_at < now() - interval '30 days') as "30日より古い行",
  (select count(*) from public.media_relay_jobs) as "全部の行";

-- ── あとで使うもの（今は流さない）──────────────────────────────────────────
-- 進み具合を見る:
--   select count(*) filter (where status in ('done','failed','expired') and updated_at < now() - interval '30 days') as older_than_30d,
--          count(*) as all_rows,
--          to_char(min(updated_at) at time zone 'Asia/Tokyo', 'MM/DD HH24:MI') as oldest
--     from public.media_relay_jobs;
-- 直近の実行結果:
--   select to_char(d.start_time at time zone 'Asia/Tokyo','MM/DD HH24:MI') as started, d.status, d.return_message
--     from cron.job_run_details d join cron.job j on j.jobid = d.jobid
--    where j.jobname = 'relay-rows-purge-30d' order by d.start_time desc limit 5;
-- やめるとき（月1回・90日の掃除だけに戻る）:
--   select cron.unschedule('relay-rows-purge-30d');
