// 全国エステランキングの写真を、コネックエフで変えたら自動で送る（第2065便・2026-12-01・カッキーさん「自動にしたい」）。
//   ★ 表 conecf_zenkoku_photo_sync（追加SQL_第2065便）: 女子ごとに「前回送った写真（sent_key）」と「変わったのに気づいた写真・時刻（seen_key・seen_at）」。
//   ★ 5分ごとの周（/api/admin/ekichika-bump）:
//      ・行が無い女子 … 今の写真を「送った」として覚えるだけ（入れたとたんに全員分を送り直して、承認待ちを大量に作らない）
//      ・送った写真と違う … 気づいた時刻を書く。★ そこから ZENKOKU_PHOTO_SETTLE_MIN 分、写真がそれ以上変わらなければ送る（続けて入れ替えても1回）
//   ★ 店ごとに1回のログインでまとめて送る。始められなかった（別の流れが走っていた）ときは何も書かない＝次の周でやり直す。
//   ★ 「全国エステランキングへ写真を送る」のボタンで送ったときも、送った写真として覚える（rememberZenkokuPhotosSent）。
//   ★ 表が無い（SQL 前）ときは何もしない。

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadCastIds } from '@/lib/mediaCastIds';
import { conecfTargetBlock } from '@/app/lib/conecf/targets';
import { resolveEsutamaPhotoFile } from '@/app/lib/media/therapistPhotoFile';

export const ZENKOKU_PHOTO_SETTLE_MIN = 10;
const MAX = 3;

type ThRow = { id: number; name: string | null; profile_image_url: string | null; profile_images: unknown };
export type ZenkokuPhotoItem = { therapistId: number; gid: string; name: string; photos: Array<{ bucket: string; path: string }> };

/** 今の写真（最大3枚・送る順）の URL */
export function zenkokuPhotoUrls(th: { profile_image_url?: string | null; profile_images?: unknown }): string[] {
  const urls = [String(th.profile_image_url ?? ''), ...((Array.isArray(th.profile_images) ? th.profile_images : []) as unknown[]).map(String)].filter(Boolean);
  return [...new Set(urls)].slice(0, MAX);
}
export const zenkokuPhotoKey = (urls: string[]) => urls.join('\n');

/** 送る写真のファイル（用意できたものだけ） */
export async function resolveZenkokuPhotos(svc: SupabaseClient, urls: string[]): Promise<Array<{ bucket: string; path: string }>> {
  const out: Array<{ bucket: string; path: string }> = [];
  for (const u of urls) {
    if (out.length >= MAX) break;
    const got = await resolveEsutamaPhotoFile(svc, { profileImageUrl: u });
    if (got.ok) out.push({ bucket: got.file.bucket, path: got.file.path });
  }
  return out;
}

/** 送った写真として覚える（ボタン・自動の両方）。★ 表が無ければ黙って何もしない */
export async function rememberZenkokuPhotosSent(svc: SupabaseClient, salonId: number, rows: Array<{ therapistId: number; key: string }>, nowIso: string): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await svc.from('conecf_zenkoku_photo_sync').upsert(
    rows.map((r) => ({ therapist_id: r.therapistId, salon_id: salonId, sent_key: r.key, sent_at: nowIso, seen_key: null, seen_at: null, updated_at: nowIso })),
    { onConflict: 'therapist_id' },
  );
  if (error && !/conecf_zenkoku_photo_sync/.test(error.message)) console.error('[zenkoku-photo] 送った写真を覚えられなかった', salonId, error.message);
}

export type ZenkokuPhotoPlan = { ready: boolean; items: ZenkokuPhotoItem[]; keys: Map<number, string>; note: string };

/**
 * ★ 1店ぶん。送る方を決める（表の印もここで書く）。★ 送る方が居なければ items は空
 */
export async function planZenkokuPhotoSync(svc: SupabaseClient, input: { salonId: number; slot: number; now: Date }): Promise<ZenkokuPhotoPlan> {
  const { salonId, slot, now } = input;
  const nowIso = now.toISOString();
  const keys = new Map<number, string>();
  const ths = await svc.from('therapists').select('id, name, profile_image_url, profile_images').eq('salon_id', salonId);
  if (ths.error) return { ready: true, items: [], keys, note: 'セラピストを読めなかった' };
  const rows = (ths.data ?? []) as ThRow[];
  const { maps, error: castErr } = await loadCastIds(svc, { therapists: rows.map((t) => ({ id: Number(t.id), import_cast_id: null })), provider: 'zenkoku', slot });
  if (castErr) return { ready: true, items: [], keys, note: '連携を読めなかった' };
  const linked = rows.filter((t) => !!maps.castIdOf.get(Number(t.id)));
  if (linked.length === 0) return { ready: true, items: [], keys, note: '連携している方がいない' };
  const st = await svc.from('conecf_zenkoku_photo_sync').select('therapist_id, sent_key, seen_key, seen_at').in('therapist_id', linked.map((t) => Number(t.id)));
  if (st.error) return { ready: false, items: [], keys, note: '表が無い（追加SQL_第2065便の前）' };
  const stOf = new Map((st.data ?? []).map((r) => [Number(r.therapist_id), r]));
  const init: Array<{ therapistId: number; key: string }> = [];
  const items: ZenkokuPhotoItem[] = [];
  for (const t of linked) {
    const id = Number(t.id);
    const urls = zenkokuPhotoUrls(t);
    const key = zenkokuPhotoKey(urls);
    const s = stOf.get(id);
    if (!s) { init.push({ therapistId: id, key }); continue; }
    if (String(s.sent_key ?? '') === key) {
      if (s.seen_key != null) await svc.from('conecf_zenkoku_photo_sync').update({ seen_key: null, seen_at: null, updated_at: nowIso }).eq('therapist_id', id);
      continue;
    }
    if (String(s.seen_key ?? '') !== key || !s.seen_at) {
      await svc.from('conecf_zenkoku_photo_sync').update({ seen_key: key, seen_at: nowIso, updated_at: nowIso }).eq('therapist_id', id);
      continue;
    }
    if (now.getTime() - Date.parse(String(s.seen_at)) < ZENKOKU_PHOTO_SETTLE_MIN * 60000) continue;
    // ★ 送り先で送らない設定の方・写真が無い方は、送らずに「送った」として覚える（毎周くり返さない）
    const blocked = await conecfTargetBlock(svc, { salonId, therapistId: id, provider: 'zenkoku', slot });
    const photos = blocked || urls.length === 0 ? [] : await resolveZenkokuPhotos(svc, urls);
    if (photos.length === 0) { init.push({ therapistId: id, key }); continue; }
    keys.set(id, key);
    items.push({ therapistId: id, gid: String(maps.castIdOf.get(id)), name: String(t.name ?? ''), photos });
  }
  if (init.length > 0) await rememberZenkokuPhotosSent(svc, salonId, init, nowIso);
  return { ready: true, items, keys, note: items.length > 0 ? items.map((x) => x.name).join('・') + 'さんの写真が変わった' : '変わった方はいない' };
}
