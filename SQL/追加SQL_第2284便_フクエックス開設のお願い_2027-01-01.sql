-- 第2284便（2027-01-01・カッキーさん／アロマメイ様）: お店からセラピストへ送る「フクエックス開設のお願い」の記録。
--   ・コネックエフの「セラピストページ登録状況」から、お店が未開設の子へお願いを送る。
--   ・セラピストページ（/cast）に「お店から、フクエックス開設のお願いが届いています」の帯を出す（開設する／今はしない）。メールでは知らせない。
--   ・status = 'pending'  … お願い中（帯を出す）
--     status = 'declined' … 本人が「今はしない」を選んだ（帯を出さない・お店には「見送り」と見える）
--   ・「開設済み」はこの表に書かない（フクエックスのアカウント x_profiles があるかどうかで分かる）。
--   ・1人につき1行（お願いし直すと同じ行を上書きして、回数を足す）。
-- ★ 開設は本人の任意（2026-10-14 の決まり）。この表があっても、アカウントが勝手に作られることはない。
-- ★ therapists に列を足さない理由：therapists は表ごと anon（ログインしていない人）にも読める。
--   「お願いされている」「見送った」ことが公開 API から読めないよう、サーバーだけが読める別の表に置く（第2217便と同じ考え）。
-- ★ 新しい表を1つ足すだけ。今ある表・データは変えない。何回流しても同じ結果になる。
-- ★ PUSH との順番：この SQL を先に流す（表が無いあいだは、お願いのボタンを押すと「まだ使えません」と出るだけ。ほかの画面は今までどおり）。
-- ★ Supabase の「kacky104's Project」の SQL Editor で実行してください。

begin;

create table if not exists public.x_open_requests (
  id            bigint generated always as identity primary key,
  therapist_id  bigint      not null references public.therapists(id) on delete cascade,
  salon_id      integer     not null references public.salons(id) on delete cascade,
  status        text        not null default 'pending' check (status in ('pending', 'declined')),
  requested_at  timestamptz not null default now(),   -- いちばん新しいお願いの日時
  requested_by  uuid,                                 -- 送った人（お店のオーナー・運営）
  request_count integer     not null default 1,       -- お願いした回数
  responded_at  timestamptz                           -- 本人が「今はしない」を選んだ日時
);

comment on table public.x_open_requests is
  E'お店からセラピストへの「フクエックス開設のお願い」（第2284便）。1人1行。pending＝お願い中・declined＝本人が見送り。開設済みは x_profiles で判定。★ service_role 専用（RLS 有効・anon/authenticated は全部閉じる）。';

-- 1人につき1行
create unique index if not exists x_open_requests_therapist_uq
  on public.x_open_requests (therapist_id);

create index if not exists x_open_requests_salon_idx
  on public.x_open_requests (salon_id);

alter table public.x_open_requests enable row level security;
revoke all on public.x_open_requests from anon, authenticated;

commit;

-- 確かめ（読むだけ）: rows 0・anon_can_read false・rls true なら OK
select
  (select count(*) from public.x_open_requests) as rows,
  has_table_privilege('anon', 'public.x_open_requests', 'SELECT') as anon_can_read,
  (select relrowsecurity from pg_class where oid = 'public.x_open_requests'::regclass) as rls;

-- ★ 戻すとき（先にコードを戻してから）
-- drop table if exists public.x_open_requests;
