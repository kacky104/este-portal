-- 第2073便（2026-12-02・カッキーさん）はじめての風俗アルバイト（www.fuzoku-job109.com）の上位表示ボタンをコネックエフで自動に（コネクト様の依頼・ベンリーから移す）
-- ★ 1店 = 1行。★ 運営が /admin で ON にした店だけ（admin_enabled）。店舗様はコネックエフで自動の ON/OFF と時刻を決める
-- ★ times_min の時刻が来るたびに、上位表示の画面で「あと◯回」を読み、残っていれば1回押す（0回なら押さない）
-- ★ ログインのメールアドレス・パスワードは今までの salon_media_credentials に provider='job109' で入れる（★ この表は provider に CHECK が無いので変更なし）
-- ★ RLS は閉じる（service_role のサーバーだけが読み書き。ほかの表と同じ）
-- ★ この SQL を流しただけでは何も変わりません（auto が false・時刻も空）

create table if not exists public.conecf_job109_bump (
  salon_id        bigint      primary key references public.salons(id) on delete cascade,
  admin_enabled   boolean     not null default false,   -- 運営が開けた店だけ
  auto            boolean     not null default false,   -- 店舗様の自動 ON/OFF
  times_min       integer[]   not null default '{}',    -- 朝6時はじまりの分（6:11 = 371、翌0:01 = 1441）。24個まで
  read_at         timestamptz,                          -- 最後に始めた時刻（同じ時刻に二重に押さない）
  last_at         timestamptz,                          -- 最後に押せた（または残り0で済ませた）時刻
  last_outcome    text,
  last_remaining  integer,                              -- 最後に読んだ「本日の残り回数」
  updated_at      timestamptz not null default now()
);
alter table public.conecf_job109_bump enable row level security; -- ポリシー無し
revoke all on public.conecf_job109_bump from anon, authenticated;

comment on table public.conecf_job109_bump is
  E'コネックエフのはじめての風俗アルバイト上位表示（第2073便）。★ admin_enabled・auto 既定 false。★ times_min の時刻ごとに残りがあれば1回押す。★ service_role 専用。';

-- ★ コネクト様（salon_id=15）: 運営として開けるだけ（自動は OFF・時刻は空。ベンリーを止めてから画面で入れて ON）
insert into public.conecf_job109_bump (salon_id, admin_enabled)
values (15, true)
on conflict (salon_id) do nothing;

-- 確認: select salon_id, admin_enabled, auto, times_min, read_at, last_at, last_outcome, last_remaining from public.conecf_job109_bump;
