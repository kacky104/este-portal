import type { Metadata } from 'next';
import { loadStaffView, type StaffViewRoom } from '@/app/lib/crm/staffView';
import { staffClock } from '@/lib/crmStaffView';
import { roomColor } from '@/app/lib/crm/types';
import { AutoRefresh } from './AutoRefresh';

// フクエスCRM「スタッフ用ページ（部屋の空き状況）」（第2183便・2026-12-23・アロマメイ様のご要望）。
// ★ 見るだけのページ。ボタンは1つも置かない（スタッフさんが予約や設定を扱えないように）。
// ★ ログインなし。お店が設定で出した専用アドレス（鍵つき）からだけ開ける。
// ★ 出すのは部屋の名前・予約の時間帯・部屋メモだけ（お客様・料金・報酬・女子の名前は出さない＝読み込みもしない）。
// ★ 毎回その場のデータで作る（キャッシュしない）。検索にも出さない。題名に店名や業種を出さない。

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '部屋の状況',
  description: '',
  robots: { index: false, follow: false },
  openGraph: null,
  twitter: null,
};

const STATE = {
  busy: { label: '使用中', box: 'border-rose-300 bg-rose-50', text: 'text-rose-700' },
  soon: { label: 'まもなく予約', box: 'border-amber-300 bg-amber-50', text: 'text-amber-700' },
  free: { label: '空き', box: 'border-emerald-300 bg-emerald-50', text: 'text-emerald-700' },
} as const;

function dayLabel(dateISO: string): string {
  return new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', weekday: 'short' }).format(new Date(dateISO + 'T12:00:00+09:00'));
}

function RoomCard({ r, dateISO }: { r: StaffViewRoom; dateISO: string }) {
  const s = STATE[r.state];
  const c = roomColor(r.colorKey || undefined);
  const t = (ms: number) => staffClock(ms, dateISO);
  const line = r.state === 'busy'
    ? `${t(r.untilMs ?? 0)} まで` + (r.nextMs != null ? `（次は ${t(r.nextMs)} から）` : '')
    : r.state === 'soon'
      ? `${t(r.nextMs ?? 0)} から`
      : r.nextMs != null ? `次の予約は ${t(r.nextMs)} から` : 'このあと予約はありません';
  return (
    <li className={`border-2 ${s.box} p-3`}>
      <div className="flex items-center justify-between gap-2">
        <span className="px-2 py-0.5 text-[15px] font-black" style={{ backgroundColor: c.bg, color: c.fg }}>{r.room}</span>
        <span className={`text-[20px] font-black ${s.text}`}>{s.label}</span>
      </div>
      <p className="mt-1 text-right text-[15px] font-bold text-slate-800">{line}</p>
      {r.rest.length > 0 && (
        <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
          このあとの予約：{r.rest.map((x) => `${t(x.startMs)}〜${t(x.endMs)}`).join('／')}
        </p>
      )}
      {r.note && <p className="mt-2 whitespace-pre-wrap border-t border-slate-200 pt-2 text-[14px] leading-relaxed text-slate-800">メモ：{r.note}</p>}
    </li>
  );
}

export default async function StaffRoomsPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const v = await loadStaffView(token);
  if (!v.ok) {
    return (
      <main className="mx-auto w-full max-w-md bg-white px-5 py-16 text-center">
        <p className="text-[15px] leading-relaxed text-slate-600">このページはいま使えません。お店の方に、新しいアドレスを聞いてください。</p>
      </main>
    );
  }
  return (
    <main className="mx-auto min-h-screen w-full max-w-md bg-white px-4 py-5">
      <AutoRefresh everyMs={60_000} />
      <h1 className="text-[20px] font-black text-slate-900">部屋の空き状況</h1>
      <p className="mt-0.5 text-[13px] font-bold text-slate-600">{v.salonName}　{dayLabel(v.dateISO)}　{staffClock(v.nowMs, v.dateISO)} 現在</p>
      <p className="mt-1 text-[12px] leading-relaxed text-slate-500">
        1分ごとに自動で新しくなります。時刻は予約の予定です。延長などで前後することがあります。
      </p>
      {v.rooms.length === 0 ? (
        <p className="mt-6 border border-slate-200 p-4 text-[14px] text-slate-600">部屋がまだ登録されていません。</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {v.rooms.map((r) => <RoomCard key={r.room} r={r} dateISO={v.dateISO} />)}
        </ul>
      )}
      {v.unplaced > 0 && (
        <p className="mt-4 border border-amber-300 bg-amber-50 p-3 text-[13px] font-bold leading-relaxed text-amber-800">
          部屋が決まっていない予約が {v.unplaced}件あります。上の「空き」の部屋を使うかもしれません。入る前に、お店の方に確かめてください。
        </p>
      )}
    </main>
  );
}
