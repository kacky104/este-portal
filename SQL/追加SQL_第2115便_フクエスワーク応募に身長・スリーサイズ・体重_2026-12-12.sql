-- 第2115便（2026-12-12）: フクエスワークの WEB 応募に、任意の 身長・スリーサイズ・体重 を足す。
-- どれも空欄（null）可。今までの応募には影響しない。
-- ★ この SQL を流してから push すること（先に push すると応募の保存が列なしで失敗する）。
alter table public.job_applications
  add column if not exists height smallint,
  add column if not exists bust   smallint,
  add column if not exists waist  smallint,
  add column if not exists hip    smallint,
  add column if not exists weight smallint;

-- 確認
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'job_applications'
  and column_name in ('height','bust','waist','hip','weight')
order by column_name;
