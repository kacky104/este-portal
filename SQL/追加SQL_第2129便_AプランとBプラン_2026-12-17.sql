-- 第2129便（2026-12-17・カッキーさん）: 有料掲載の店舗に、Aプラン／Bプランを付ける。
-- ★ PUSH の【前】に流す（先に PUSH すると、/admin の掲載店舗一覧が読めなくなる）。
-- ★ 今の店舗は全店 Aプランになる。Bプランにする店は、あとから /admin の店舗編集で切り替える。
-- ★ 今ある列・決まり（listing_plan・salons_guard_admin_columns）は変えない。何回流しても同じ結果になる。

begin;

-- 1) 列を足す（A か B だけ・空は入らない）
alter table public.salons
  add column if not exists plan_tier text not null default 'A'
  constraint salons_plan_tier_check check (plan_tier in ('A', 'B'));

comment on column public.salons.plan_tier is '有料掲載のプラン（第2129便）: A=セラピスト2段 / B=1段・一覧では必ずAの下。無料掲載（listing_plan=free）では使わない。運営だけが変更できる。';

grant select (plan_tier) on public.salons to anon, authenticated;
grant update (plan_tier) on public.salons to authenticated;

-- 2) 店舗オーナーが自分で変えられないようにする（運営とサーバーだけ）
create or replace function public.salons_guard_plan_tier()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null
     or auth.uid() = '63aca737-b399-4fb2-bf92-8a3816955d69'::uuid then
    return new;
  end if;
  if new.plan_tier is distinct from old.plan_tier then
    raise exception 'この項目は運営だけが変更できます' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists salons_guard_plan_tier on public.salons;
create trigger salons_guard_plan_tier
  before update of plan_tier on public.salons
  for each row execute function public.salons_guard_plan_tier();

commit;

-- 確かめ（読むだけ）: 全店 A になっていれば OK
select plan_tier, listing_plan, count(*) from public.salons group by 1, 2 order by 1, 2;

-- ★ 戻すとき（先にコードを戻してから）
-- drop trigger if exists salons_guard_plan_tier on public.salons;
-- drop function if exists public.salons_guard_plan_tier();
-- alter table public.salons drop column if exists plan_tier;
