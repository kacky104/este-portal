import type { SupabaseClient } from '@supabase/supabase-js';
import { isOpsStopLevel, type OpsStop } from '@/lib/opsStop';

// 店舗の利用の停止を読む（第2217便）。★ サーバー専用（service_role のクライアントを渡す。表は anon/authenticated から読めない）。
//
// ★★★ 読めなかったとき（表がまだ無い・通信の不調）は【止めていない】として返す。
//   読み取りの不調で、ふつうに使っている店を締め出さないため。止めるのは「止めている行を確かに読めたとき」だけ。

/** いま止めているか。止めていない・読めないときは null */
export async function readOpsStop(svc: SupabaseClient, salonId: number): Promise<OpsStop | null> {
  if (!Number.isInteger(salonId) || salonId <= 0) return null;
  try {
    const { data, error } = await svc
      .from('salon_ops_stops')
      .select('level, stopped_at')
      .eq('salon_id', salonId)
      .is('released_at', null)
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error('[opsStop] 読めませんでした（止めていない扱い）', error.message);
      return null;
    }
    if (!data || !isOpsStopLevel(data.level)) return null;
    return { level: data.level, stoppedAt: String(data.stopped_at) };
  } catch (e) {
    console.error('[opsStop] 読めませんでした（止めていない扱い）', e);
    return null;
  }
}
