-- 第2217便（2026-12-31・カッキーさん）: 店舗の利用を、運営が手で止める・戻すための表。
--   設計は プロジェクトの「設計メモ_利用の停止_2段階_2026-12-31」。
--   ・level = 'ops'   … 第1段階「操作を止める」（入金遅れ）。掲載はそのまま。マイページ・コネックエフ・フクエスCRM・電話通知を止める。
--   ・level = 'ended' … 第2段階「掲載を終了する」（契約終了）。第2219便で使う。今回の画面からは入れない。
-- ★ salons に列を足さない理由：salons は表ごと anon（ログインしていない人）にも読める。
--   「止めている」ことが公開 API から読めないよう、サーバーだけが読める別の表に置く（第1704便の電話通知の設定と同じ考え）。
-- ★ 新しい表を1つ足すだけ。今ある表・データは変えない。何回流しても同じ結果になる。
-- ★ PUSH との順番は問わない（表が無いあいだ、コードは「止めている店なし」として動く）。
-- ★ Supabase の「kacky104's Project」の SQL Editor で実行してください。

begin;

create table if not exists public.salon_ops_stops (
  id           bigint generated always as identity primary key,
  salon_id     integer     not null references public.salons(id) on delete cascade,
  level        text        not null check (level in ('ops', 'ended')),
  note         text,                                   -- 運営だけのメモ（お店の画面には出さない）
  prev         jsonb       not null default '{}'::jsonb, -- 戻すための控え（第2段階で使う：前の掲載プランなど）
  stopped_at   timestamptz not null default now(),
  stopped_by   uuid,
  released_at  timestamptz,                            -- 戻した日時。空＝いま止めている
  released_by  uuid
);

comment on table public.salon_ops_stops is
  E'店舗の利用の停止（第2217便）。released_at が空の行＝いま止めている。戻すと released_at が入り、履歴として残る。★ service_role 専用（RLS 有効・anon/authenticated は全部閉じる）。';

-- 1店につき「いま止めている」行は1つだけ
create unique index if not exists salon_ops_stops_one_active
  on public.salon_ops_stops (salon_id) where released_at is null;

create index if not exists salon_ops_stops_salon_idx
  on public.salon_ops_stops (salon_id, stopped_at desc);

alter table public.salon_ops_stops enable row level security;
revoke all on public.salon_ops_stops from anon, authenticated;

commit;

-- 確かめ（読むだけ）: rows 0・anon_can_read false・rls true なら OK
select
  (select count(*) from public.salon_ops_stops) as rows,
  has_table_privilege('anon', 'public.salon_ops_stops', 'SELECT') as anon_can_read,
  (select relrowsecurity from pg_class where oid = 'public.salon_ops_stops'::regclass) as rls;

-- ★ 戻すとき（先にコードを戻してから）
-- drop table if exists public.salon_ops_stops;
