import { NextResponse } from 'next/server';
import { getCrmIncomingCalls, lookupCtiCaller } from '@/app/actions/crmCti';

// ── フクエスCRM 着信ポップ：開いている画面が「新しい着信は？」「この番号はだれ？」と聞く口（第2135便・2026-12-19）──
//   POST /api/crm/incoming   body(JSON): { salonId, after: number | null }  … 着信の見張り（getCrmIncomingCalls と同じ返事）
//                                        { salonId, phone: "090…" }         … ポップの中身（lookupCtiCaller と同じ返事）
//
// ★★ なぜ Server Action を直接呼ばないか
//   Server Action の番号はビルドごとに変わる。画面を開いたままデプロイをまたぎ、Vercel の Skew Protection の期限（12時間）を
//   過ぎると、古い画面からの呼び出しが失敗する＝受付で開きっぱなしの CRM だけ、着信ポップが黙って止まる。
//   この URL は変わらないので、古い画面からでもずっと聞ける。
// ★★ 開いたままの古い画面が呼ぶので、body と返事の形を変えるときは【足すだけ】にする（消さない・名前を変えない）。
// ★ 守りは action の中の assertCrmOwner（ログイン・オーナー本人か運営・契約中・規約同意）。ここでは緩めない。読むだけ。
// ★ 電話番号は URL に入れない（記録に残るため）＝ POST。
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

export async function POST(req: Request) {
  let body: Record<string, unknown> = {};
  try { const v = await req.json(); if (v && typeof v === 'object') body = v as Record<string, unknown>; } catch { /* 下で断る */ }
  const salonId = Number(body.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) {
    return NextResponse.json({ ok: false, error: '店舗が不正です' }, { status: 400, headers: NO_STORE });
  }
  if (typeof body.phone === 'string') {
    return NextResponse.json(await lookupCtiCaller(salonId, body.phone.slice(0, 20)), { headers: NO_STORE });
  }
  const after = body.after == null ? null : Number(body.after);
  if (after !== null && (!Number.isInteger(after) || after < 0)) {
    return NextResponse.json({ ok: false, error: '番号が不正です' }, { status: 400, headers: NO_STORE });
  }
  return NextResponse.json(await getCrmIncomingCalls(salonId, after), { headers: NO_STORE });
}
