-- 第2065便（2026-12-01・カッキーさん「全国エステランキングの写真を自動にしたい」）
--   conecf_zenkoku_photo_sync … 女子ごとに「前回全国エステランキングへ送った写真」と「変わったのに気づいた写真・時刻」。
--   5分ごとの周が、写真が変わって10分そのままの方を全国エステランキングへ送る。
--   ★ 表を作ったあとの最初の周は、全員の今の写真を「送った」として覚えるだけ（送り直さない）。
--   ★ 読み書きはサーバー（service_role）だけ。RLS を ON・ポリシーなし＝画面からは読めない。
--   ★ 何度流しても同じ結果。★ 流すプロジェクト: kacky104's Project（フクエス）

create table if not exists public.conecf_zenkoku_photo_sync (
  therapist_id bigint primary key references public.therapists(id) on delete cascade,
  salon_id     bigint not null,
  sent_key     text,
  sent_at      timestamptz,
  seen_key     text,
  seen_at      timestamptz,
  updated_at   timestamptz not null default now()
);

alter table public.conecf_zenkoku_photo_sync enable row level security;

-- 確かめ（0行返る＝表ができた。最初の周のあと、連携している方の行が入る）
select count(*) as rows from public.conecf_zenkoku_photo_sync;
