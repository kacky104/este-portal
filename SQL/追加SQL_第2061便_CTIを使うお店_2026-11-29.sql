-- 第2061便（2026-11-29・カッキーさん「CTI はお得意様だけの機能に。/admin で店舗別に選べるように」）
--   salons.crm_cti_enabled … true のお店にだけ、フクエスCRM に「着信履歴」のタブ・設定の「着信ポップ」・着信の窓を出す。
--   既定は false。切り替えは /admin の「CRM：着信ポップ（CTI）」の「CTI を使うお店」で。
--   ★ いま端末（トークン）を出してあるお店は、そのまま使えるように true にしておく（オイルクエスト様など）。
--   ★ 何度流しても同じ結果。★ 流す前でも画面は今までどおり動く（列が無いときは全店で使える扱い）。
--   ★ 流すプロジェクト: kacky104's Project（フクエス）

alter table public.salons
  add column if not exists crm_cti_enabled boolean not null default false;

update public.salons s
   set crm_cti_enabled = true
 where s.crm_cti_enabled = false
   and exists (select 1 from public.crm_cti_devices d where d.salon_id = s.id);

-- 確かめ（CTI を使うお店の一覧。端末を出してあるお店が並ぶ）
select s.id, s.name, s.crm_cti_enabled,
       (select count(*) from public.crm_cti_devices d where d.salon_id = s.id) as devices
from public.salons s
where s.crm_cti_enabled = true
order by s.id;
