import type { Metadata } from 'next';
import { loadStaffView, type StaffViewRoom } from '@/app/lib/crm/staffView';
import { staffBar, staffClock } from '@/lib/crmStaffView';
import { roomColor } from '@/app/lib/crm/types';
import { AutoRefresh } from './AutoRefresh';
import { ScrollToNow } from './ScrollToNow';

// フクエスCRM「スタッフ用ページ（部屋の空き状況）」（第2183便・2026-12-23・アロマメイ様のご要望）。
// ★ 見るだけのページ。ボタンは1つも置かない（スタッフさんが予約や設定を扱えないように）。
// ★ ログインなし。お店が設定で出した専用アドレス（鍵つき）からだけ開ける。
// ★ 出すのは部屋の名前・予約の時間帯・部屋メモだけ（お客様・料金・報酬は出さない＝読み込みもしない）。
// ★★ 第2190便（アロマメイ様）: お店が設定で「女子の名前を出す」にしたときだけ、部屋の名前の下と帯の中に女子の名前を出す（既定は出さない）。
// ★ 毎回その場のデータで作る（キャッシュしない）。検索にも出さない。題名に店名や業種を出さない。
// ★★ 第2184便（カッキーさん）: 部屋ごとのカードをやめて、タイムライン（縦＝部屋・横＝時刻）に。CRM のスケジュールと同じ見方。

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '部屋の状況',
  description: '',
  robots: { index: false, follow: false },
  openGraph: null,
  twitter: null,
};

const HOUR_PX = 64;   // 1時間の幅
const LABEL_PX = 92;  // 左の部屋の名前の幅
const ROW_PX = 44;    // 1行の高さ
const ROW_PX_NAMES = 56; // 女子の名前を出すときの1行の高さ（名前の行のぶん）

const STATE = {
  busy: { label: '使用中', text: 'text-rose-600' },
  soon: { label: 'まもなく', text: 'text-amber-600' },
  free: { label: '空き', text: 'text-emerald-600' },
} as const;

function dayLabel(dateISO: string): string {
  return new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', weekday: 'short' }).format(new Date(dateISO + 'T12:00:00+09:00'));
}

type Axis = { startMin: number; endMin: number };

function Row({ r, axis, baseMs, nowMs, dateISO, width, showNames }: { r: StaffViewRoom; axis: Axis; baseMs: number; nowMs: number; dateISO: string; width: number; showNames: boolean }) {
  const c = roomColor(r.colorKey || undefined);
  const s = STATE[r.state];
  return (
    <div className="flex border-b border-slate-200" style={{ height: showNames ? ROW_PX_NAMES : ROW_PX }}>
      <div className="sticky left-0 z-20 flex shrink-0 flex-col justify-center border-r border-slate-300 bg-white px-1.5" style={{ width: LABEL_PX }}>
        <span className="truncate px-1 text-[13px] font-black leading-[18px]" style={{ backgroundColor: c.bg, color: c.fg }}>{r.room}</span>
        {showNames && <span className="mt-0.5 truncate text-[11px] font-bold leading-[13px] text-slate-700" title={r.names.join('・')}>{r.names.length > 0 ? r.names.join('・') : '—'}</span>}
        <span className={`mt-0.5 text-[12px] font-black leading-none ${s.text}`}>{s.label}</span>
      </div>
      <div className="relative shrink-0" style={{ width, backgroundImage: 'repeating-linear-gradient(to right, #e2e8f0 0, #e2e8f0 1px, transparent 1px, transparent ' + HOUR_PX + 'px)' }}>
        {r.slots.map((x, i) => {
          const b = staffBar(x, axis, baseMs);
          if (!b) return null;
          const past = x.endMs <= nowMs;
          const cur = !past && x.startMs <= nowMs;
          const cls = past ? 'bg-slate-300 text-slate-600' : cur ? 'bg-rose-500 text-white' : 'bg-indigo-500 text-white';
          return (
            <div key={i} className={`absolute top-1.5 bottom-1.5 flex flex-col justify-center overflow-hidden whitespace-nowrap border border-white px-1 text-[11px] font-bold leading-[14px] ${cls}`}
              style={{ left: b.leftPct + '%', width: b.widthPct + '%' }} title={x.name}>
              {showNames && x.name && <span className="overflow-hidden text-ellipsis">{x.name}</span>}
              {/* ★ 第2186便: 帯の中は「翌」を付けない（上の時刻の目盛りで分かる。付けると帯からはみ出して切れる） */}
              <span>{staffClock(x.startMs, dateISO).replace('翌', '')}〜{staffClock(x.endMs, dateISO).replace('翌', '')}</span>
            </div>
          );
        })}
      </div>
    </div>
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
  const { axis, baseMs, nowMs, dateISO } = v;
  const hours: number[] = [];
  for (let m = axis.startMin; m < axis.endMin; m += 60) hours.push(m / 60);
  const width = hours.length * HOUR_PX;
  const nowMin = (nowMs - baseMs) / 60_000;
  const nowIn = nowMin >= axis.startMin && nowMin <= axis.endMin;
  const nowLeft = LABEL_PX + ((nowMin - axis.startMin) / 60) * HOUR_PX;
  const notes = v.rooms.filter((r) => r.note);
  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl bg-white px-3 py-4">
      <AutoRefresh everyMs={60_000} />
      <h1 className="text-[20px] font-black text-slate-900">部屋の空き状況</h1>
      <p className="mt-0.5 text-[13px] font-bold text-slate-600">{v.salonName}　{dayLabel(dateISO)}　{staffClock(nowMs, dateISO)} 現在</p>
      <p className="mt-1 text-[12px] leading-relaxed text-slate-500">
        色の帯が予約の時間（お客様が居る時間）です。赤い線が今の時刻。1分ごとに自動で新しくなります。時刻は予約の予定で、延長などで前後することがあります。
      </p>
      {/* ★ 第2199便（オイルクエスト様）: 部屋メモは表の上に（部屋が多いと、スマホでは表の下まで送らないと見えなかった）。1つも無いときも、出る場所が分かるように一言だけ出す */}
      {v.rooms.length > 0 && (
        <section className="mt-3">
          <h2 className="text-[14px] font-black text-slate-800">部屋メモ</h2>
          {notes.length === 0 ? (
            <p className="mt-0.5 text-[13px] text-slate-500">部屋メモはまだありません。</p>
          ) : (
            <ul className="mt-1 divide-y divide-slate-200 border border-slate-200">
              {notes.map((r) => {
                const c = roomColor(r.colorKey || undefined);
                return (
                  <li key={r.room} className="flex items-start gap-2 p-2">
                    <span className="shrink-0 px-1.5 text-[13px] font-black leading-[20px]" style={{ backgroundColor: c.bg, color: c.fg }}>{r.room}</span>
                    <span className="min-w-0 whitespace-pre-wrap break-words text-[14px] leading-[20px] text-slate-800">{r.note}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <p className="mt-3 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] font-bold text-slate-600">
        <span><span className="mr-1 inline-block h-3 w-5 bg-rose-500 align-middle" />今 使用中</span>
        <span><span className="mr-1 inline-block h-3 w-5 bg-indigo-500 align-middle" />このあとの予約</span>
        <span><span className="mr-1 inline-block h-3 w-5 bg-slate-300 align-middle" />終わった予約</span>
      </p>

      {v.rooms.length === 0 ? (
        <p className="mt-6 border border-slate-200 p-4 text-[14px] text-slate-600">部屋がまだ登録されていません。</p>
      ) : (
        <div id="staff-timeline" className="mt-3 overflow-x-auto border border-slate-300">
          <div className="relative" style={{ width: LABEL_PX + width }}>
            <div className="flex border-b border-slate-300 bg-slate-50" style={{ height: 26 }}>
              <div className="sticky left-0 z-20 shrink-0 border-r border-slate-300 bg-slate-50 px-1.5 text-[11px] font-bold leading-[26px] text-slate-500" style={{ width: LABEL_PX }}>部屋</div>
              {hours.map((h) => (
                <div key={h} className="shrink-0 border-l border-slate-200 pl-1 text-[12px] font-bold leading-[26px] text-slate-600" style={{ width: HOUR_PX }}>{h % 24}時</div>
              ))}
            </div>
            {v.rooms.map((r) => <Row key={r.room} r={r} axis={axis} baseMs={baseMs} nowMs={nowMs} dateISO={dateISO} width={width} showNames={v.showNames} />)}
            {nowIn && <div className="pointer-events-none absolute bottom-0 top-0 z-10 w-0.5 bg-red-600" style={{ left: nowLeft }} />}
          </div>
        </div>
      )}
      {nowIn && <ScrollToNow targetId="staff-timeline" left={Math.max(0, Math.round(nowLeft - LABEL_PX - HOUR_PX))} />}

      {v.unplaced > 0 && (
        <p className="mt-3 border border-amber-300 bg-amber-50 p-3 text-[13px] font-bold leading-relaxed text-amber-800">
          部屋が決まっていない予約が {v.unplaced}件あります。帯の無い部屋を使うかもしれません。入る前に、お店の方に確かめてください。
        </p>
      )}
    </main>
  );
}
