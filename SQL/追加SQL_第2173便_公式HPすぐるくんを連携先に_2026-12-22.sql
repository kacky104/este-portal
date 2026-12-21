-- 第2173便（2026-12-22・カッキーさん）: 公式HP「すぐるくん」をコネックエフの連携先に足す土台（アイリス様のご相談）。
--
-- ★ この SQL を流しただけでは何も変わりません（どの店にも出ない・何も送らない）。
--   ① salon_import_sources.provider に 'suguru' を許す（第1772便と同じやり方。CHECK 制約を外して付け直す）
--   ② どの店に出すかの表 conecf_suguru を作る（エステ魂オプションなどと同じ：運営が /admin で ON にした店だけ）
-- ★ salon_media_credentials.provider には CHECK が無い（text）。触らない。
--   公式HPのアドレス（ドメイン）は、いまある shop_id の欄に入れる（新しい列は作らない）。
-- ★ 実行は Supabase の SQL Editor で、①→②→確認の順に。

-- ① 制約を付け直す
do $$
begin
  if exists (
    select 1 from pg_constraint
     where conname = 'salon_import_sources_provider_check'
       and conrelid = 'public.salon_import_sources'::regclass
  ) then
    alter table public.salon_import_sources
      drop constraint salon_import_sources_provider_check;
  end if;
  alter table public.salon_import_sources
    add constraint salon_import_sources_provider_check
    check (provider in ('ekichika', 'esulove', 'esutama', 'zenkoku', 'suguru'));
end $$;

comment on column public.salon_import_sources.provider is
  E'媒体。ekichika=駅ちか / esulove=エステラブ / esutama=エステ魂（第109便） / zenkoku=全国エステランキング（第1772便） / suguru=公式HP すぐるくん（第2173便）';

-- ② どの店に出すか（1店 = 1行）
create table if not exists public.conecf_suguru (
  salon_id       bigint      primary key references public.salons(id) on delete cascade,
  admin_enabled  boolean     not null default false,   -- 運営が開けた店だけ
  updated_at     timestamptz not null default now()
);
alter table public.conecf_suguru enable row level security; -- ポリシー無し（service_role のサーバーだけが読み書き）
revoke all on public.conecf_suguru from anon, authenticated;

comment on table public.conecf_suguru is
  E'コネックエフの公式HP（すぐるくん）連携をどの店に出すか（第2173便）。★ admin_enabled 既定 false。★ 運営が /admin で ON にした店だけ、ID・パスワード登録に出す。';

-- 確認（上が「5」＝5つ並んでいる、下が「0」＝まだどの店も ON でない、なら OK）
select
  (select count(*) from regexp_matches((select pg_get_constraintdef(oid) from pg_constraint where conname = 'salon_import_sources_provider_check'), '''[a-z0-9]+''', 'g')) as "許している媒体の数",
  (select count(*) from public.conecf_suguru where admin_enabled) as "ON の店の数";
