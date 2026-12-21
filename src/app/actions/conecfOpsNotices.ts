'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import type { OpsNotice } from '@/lib/opsNotices';

// コネックエフのホームに出す「運営からのお知らせ」（第2167便・2026-12-21・カッキーさん）。
// ★ 中身はフクエスのマイページと同じ表（ops_notices）。出す先が「コネックエフ」か「両方」で、公開中のものだけ。
// ★ 読むのはサーバーから（service role）。運営・運営スタッフとして店を操作しているときも同じものが見える。
//   ★ ログインしていれば読める（お知らせは店ごとではなく、全店に同じもの）。
// ★ 読めなくても画面は止めない（空で返す＝欄が出ない）。SQL（第2167便）の前は列が無いので空になる。

export async function listConecfOpsNotices(): Promise<{ ok: true; rows: OpsNotice[] } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが必要です' };
  const { data, error } = await createServiceClient()
    .from('ops_notices')
    .select('id, notice_date, title, body, published_at, kind')
    .eq('is_published', true)
    .in('audience', ['conecf', 'both'])
    .order('notice_date', { ascending: false })
    .order('id', { ascending: false })
    .limit(50);
  if (error) {
    console.error('[conecf-ops-notices] 読めなかった', error.message);
    return { ok: false, error: error.message };
  }
  return { ok: true, rows: (data ?? []) as OpsNotice[] };
}
