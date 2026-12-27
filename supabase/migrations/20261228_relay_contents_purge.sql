-- 第2194便（2026-12-28・カッキーさん OK）: 中継ジョブ（media_relay_jobs）の、終わった行の中身を DB の中で消す
--
-- ★ 流す先はフクエスの DB（Supabase の上の名前が「kacky104's Project」・アドレスの番号が efjrpano…）。aisal-portal ではありません。
--
-- ★ 何が起きていたか（12/27 の確認）
--   終わった行の中身（暗号化した 送る中身・返事・持ち回り）は、1時間たったら消す作り。その掃除は VPS の crontab まかせで、
--   11/15 0:40 を最後に止まっていた。中身ありの行が 316,259件・約5.4GB（返事 3.9GB・持ち回り 0.85GB・送る中身 0.7GB）。1日 約135MB ずつ増えていた。
--
-- ★ この SQL がすること
--   1. 関数 media_relay_jobs_purge_contents(p_limit) … 終わって1時間たった行の「中身だけ」を、古い順に p_limit 件まで空にする。
--        request_enc → '(purged)'／response_enc・context_enc → null／purged_at → 今
--      ★ 行は消さない（時刻・状態・http_status・bytes・error は残る）。走っている行（queued・leased・waiting）は触らない。
--      ★ アプリの purgeRelayJobs（/api/admin/relay-purge）と同じ書き換え。両方が動いても同じ結果になる。
--   2. pg_cron の仕事 relay-contents-purge … 5分ごとに 5,000件ずつ。31万件なら5〜6時間で終わる（一度に全部やらない＝DB を重くしない）。
--      たまった分が無くなったあとも、消し忘れの見張りとして残す（対象が無ければ何もしない）。
--
-- ★ 何度流しても同じ結果。PUSH との順番は問いません（第2194便のコードは「これから終わる行に中身を残さない」ほう）。
-- ★ ディスクの大きさ（12GB）は縮みません。空いた場所が使い回されるので、これ以上は増えなくなります。

create or replace function public.media_relay_jobs_purge_contents(p_limit integer default 5000)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  update public.media_relay_jobs j
     set request_enc  = '(purged)',
         response_enc = null,
         context_enc  = null,
         purged_at    = now()
    from (
      select id
        from public.media_relay_jobs
       where purged_at is null
         and status in ('done', 'failed', 'expired')
         and updated_at < now() - interval '60 minutes'
       order by updated_at
       limit greatest(1, least(coalesce(p_limit, 5000), 20000))
       for update skip locked
    ) t
   where j.id = t.id;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.media_relay_jobs_purge_contents(integer) from public, anon, authenticated;

create extension if not exists pg_cron;

-- 5分ごと・5,000件ずつ。同じ名前なら上書き
select cron.schedule(
  'relay-contents-purge',
  '*/5 * * * *',
  $$select public.media_relay_jobs_purge_contents(5000);$$
);

-- 確認（「仕事がある 1」と、今の「中身ありで終わっている行」の件数が出れば OK。件数は5分ごとに 5,000 ずつ減っていく）
select
  (select count(*) from cron.job where jobname = 'relay-contents-purge') as "仕事がある",
  (select count(*) from public.media_relay_jobs where purged_at is null and status in ('done','failed','expired')) as "中身ありで終わっている行";

-- ── あとで使うもの（今は流さない）──────────────────────────────────────────
-- 進み具合を見る:
--   select count(*) filter (where purged_at is null) as has_contents, count(*) as all_rows,
--          to_char(max(purged_at) at time zone 'Asia/Tokyo', 'MM/DD HH24:MI') as last_purged
--     from public.media_relay_jobs where status in ('done','failed','expired');
-- 直近の実行結果:
--   select to_char(d.start_time at time zone 'Asia/Tokyo','MM/DD HH24:MI') as started, d.status, d.return_message
--     from cron.job_run_details d join cron.job j on j.jobid = d.jobid
--    where j.jobname = 'relay-contents-purge' order by d.start_time desc limit 5;
-- たまった分が無くなったら、1時間に1回へ減らす（同じ名前で上書き）:
--   select cron.schedule('relay-contents-purge', '17 * * * *', $$select public.media_relay_jobs_purge_contents(5000);$$);
-- やめるとき:
--   select cron.unschedule('relay-contents-purge');
