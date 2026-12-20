-- 追加SQL_第2163便: 運営スタッフが /staff に入るときの「4つの数字」（2026-12-20・カッキーさん）
--
-- ★ 流す場所: Supabase「kacky104's Project」→ SQL Editor。★★ コードを PUSH する【前】に流す
--   （先に PUSH すると、流すまでのあいだスタッフが /staff に入れない。店舗様・運営本人には影響しない）。
-- ★ 足すだけ。今ある表・データ・決まりは変えない。何度流しても同じ。
--
-- 1人ずつ別の数字。数字そのものは残さない（1人ごとの合い言葉を混ぜて、元に戻せない形に変えたものだけ）。
-- どの表もブラウザからは読めない・書けない（サーバーだけ）。

begin;

-- ── 1. 1人ずつの数字（変えたもの）と、まちがえた回数 ──
create table if not exists public.ops_staff_pins (
  user_id      uuid primary key references public.ops_staff(user_id) on delete cascade,
  salt         text not null,
  pin_hash     text not null,
  fail_count   integer not null default 0,
  locked_until timestamptz,
  created_at   timestamptz not null default now()
);
alter table public.ops_staff_pins enable row level security;
revoke all on public.ops_staff_pins from anon, authenticated;
grant select, insert, update, delete on public.ops_staff_pins to service_role;

-- ── 2. 数字を入れたブラウザの印（12時間） ──
create table if not exists public.ops_staff_pin_sessions (
  token_hash text primary key,
  user_id    uuid not null references public.ops_staff(user_id) on delete cascade,
  expires_at timestamptz not null
);
create index if not exists ops_staff_pin_sessions_user_idx on public.ops_staff_pin_sessions (user_id);
alter table public.ops_staff_pin_sessions enable row level security;
revoke all on public.ops_staff_pin_sessions from anon, authenticated;
grant select, insert, delete on public.ops_staff_pin_sessions to service_role;

-- ── 3. 数字を確かめる（★ 同時にたくさん送られても、5回の数え方がずれないように DB の中で数える） ──
--   ok … 合っている／ng … ちがう（tries_left＝あと何回）／locked … 止めている（until まで）／none … まだ決めていない
create or replace function public.ops_staff_pin_try(p_user_id uuid, p_hash text)
returns table (result text, tries_left integer, until timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.ops_staff_pins%rowtype;
begin
  select * into r from public.ops_staff_pins p where p.user_id = p_user_id for update;
  if not found then
    return query select 'none'::text, 0, null::timestamptz; return;
  end if;
  if r.locked_until is not null and r.locked_until > now() then
    return query select 'locked'::text, 0, r.locked_until; return;
  end if;
  if r.pin_hash = p_hash then
    update public.ops_staff_pins p set fail_count = 0, locked_until = null where p.user_id = p_user_id;
    return query select 'ok'::text, 5, null::timestamptz; return;
  end if;
  if r.fail_count + 1 >= 5 then
    update public.ops_staff_pins p set fail_count = 0, locked_until = now() + interval '15 minutes' where p.user_id = p_user_id;
    return query select 'locked'::text, 0, now() + interval '15 minutes'; return;
  end if;
  update public.ops_staff_pins p set fail_count = r.fail_count + 1, locked_until = null where p.user_id = p_user_id;
  return query select 'ng'::text, 5 - (r.fail_count + 1), null::timestamptz;
end;
$$;
revoke all on function public.ops_staff_pin_try(uuid, text) from public, anon, authenticated;
grant execute on function public.ops_staff_pin_try(uuid, text) to service_role;

commit;

-- ── 確認（2・1・0 なら OK） ──
select 1 as no, '表（2 なら OK）' as item, count(*) as cnt
from pg_tables where schemaname = 'public' and tablename in ('ops_staff_pins', 'ops_staff_pin_sessions') and rowsecurity
union all
select 2, '関数（1 なら OK）', count(*) from pg_proc where proname = 'ops_staff_pin_try'
union all
select 3, 'ブラウザから触れる許可（0 なら OK）', count(*) from information_schema.role_table_grants
where table_schema = 'public' and table_name in ('ops_staff_pins', 'ops_staff_pin_sessions') and grantee in ('anon', 'authenticated')
order by no;
