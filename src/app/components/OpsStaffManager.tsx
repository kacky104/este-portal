'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminAddOpsStaff, adminListOpsStaff, adminSetOpsStaffActive, type OpsStaffLogRow, type OpsStaffRow } from '@/app/actions/opsStaff';
import { AdminHelp } from '@/app/components/AdminHelp';

const INPUT = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm';
const REASON: Record<string, string> = { request: 'お店から頼まれた', trouble: '不具合を調べる' };
const SERVICE: Record<string, string> = { crm: 'CRM', conecf: 'コネックエフ', mypage: 'マイページ' };
const dt = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

// /admin「運営スタッフ」（第2142便・2026-12-20・カッキーさん）。足す・止める・入った記録を見る。
export default function OpsStaffManager({ onToast }: { onToast: (m: string) => void }) {
  const [staff, setStaff] = useState<OpsStaffRow[] | null>(null);
  const [logs, setLogs] = useState<OpsStaffLogRow[]>([]);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const r = await adminListOpsStaff();
    if (!r.ok) { setError(r.error); return; }
    setStaff(r.staff); setLogs(r.logs); setError('');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- 開いたときに1回読む
  useEffect(() => { void load(); }, [load]);

  const add = async () => {
    setBusy(true);
    const r = await adminAddOpsStaff({ email, name });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setEmail(''); setName('');
    onToast('運営スタッフを追加しました');
    await load();
  };
  const toggle = async (s: OpsStaffRow) => {
    if (s.isActive && !window.confirm(`${s.name} さんを止めます。次の操作から、お店の画面にも審査画面にも入れなくなります。`)) return;
    setBusy(true);
    const r = await adminSetOpsStaffActive({ userId: s.userId, active: !s.isActive });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    onToast(s.isActive ? `${s.name} さんを止めました` : `${s.name} さんを再開しました`);
    await load();
  };

  return (
    <div className="space-y-4">
      <AdminHelp
        lead="運営の手伝いをする人の名簿です。スタッフは fukues.com/staff から、お店のマイページ、契約店の CRM・コネックエフ、審査画面（口コミ・求人・請求書）に入れます。"
        items={[
          '先に、ご本人に自分のメールアドレスでフクエスの会員登録をしてもらい、そのアドレスをここで追加します。',
          'お店に入るときは「お店から頼まれた」「不具合を調べる」のどちらかを選び、下の記録に残ります（12時間ごとに選び直し）。',
          'マイページ（求人・フクエスリンク・公開中のフクエスサイト・フクエックスの設定も）は掲載店ならどこでも、CRM・コネックエフは契約店だけ入れます。',
          '/admin・掲載の契約への同意・運営への問い合わせ・応募者の個人情報・お客様の削除・データの書き出し・規約の同意の代行・振込先の変更は、スタッフにはできません。',
          '公開中の口コミは「非公開にする」までです（戻せます）。完全な削除は運営本人だけが、口コミの「非公開」のタブからできます。',
          'セラピストの削除・連携サイトの ID・パスワードの登録削除も、スタッフにはできません（変更はできます）。',
          'コネックエフへの切り替えは、「お店から頼まれた」で入ったときだけできます。押すと、下の記録に残ります。元に戻せるのは運営本人だけです。',
          '「止める」を押すと、次の操作からすぐ使えなくなります。',
        ]}
      />
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">{error}</p>}

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
        <label className="min-w-[160px] flex-1"><span className="mb-1 block text-[11px] font-bold text-gray-500">名前</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={INPUT} /></label>
        <label className="min-w-[220px] flex-[2]"><span className="mb-1 block text-[11px] font-bold text-gray-500">会員登録したメールアドレス</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" className={INPUT} /></label>
        <button type="button" onClick={() => void add()} disabled={busy || !email.trim() || !name.trim()} className="rounded-lg bg-pink-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">追加する</button>
      </div>

      {staff === null ? <p className="text-xs text-gray-400">{error ? '' : '読み込み中…'}</p> : staff.length === 0 ? <p className="text-xs text-gray-400">まだいません。</p> : (
        <ul className="space-y-2">
          {staff.map((s) => (
            <li key={s.userId} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
              <div className="min-w-0 flex-1 basis-[180px]">
                <p className="text-sm font-bold text-gray-800">{s.name}</p>
                <p className="break-all text-[11px] text-gray-500">{s.email}</p>
              </div>
              <span className={`text-xs font-bold ${s.isActive ? 'text-emerald-700' : 'text-gray-400'}`}>{s.isActive ? '使えます' : `止めています${s.stoppedAt ? `（${dt(s.stoppedAt)}）` : ''}`}</span>
              <button type="button" onClick={() => void toggle(s)} disabled={busy}
                className={`rounded-lg border px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${s.isActive ? 'border-rose-200 text-rose-600' : 'border-emerald-200 text-emerald-700'}`}>{s.isActive ? '止める' : '再開する'}</button>
            </li>
          ))}
        </ul>
      )}

      <div>
        <p className="mb-2 text-sm font-bold text-gray-800">お店に入った記録（新しい100件）</p>
        {logs.length === 0 ? <p className="text-xs text-gray-400">まだありません。</p> : (
          <ul className="max-h-[420px] divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200 bg-white">
            {logs.map((l) => (
              <li key={l.id} className="px-3 py-2 text-xs leading-relaxed text-gray-600">
                <span className="tabular-nums">{dt(l.createdAt)}</span>　<b className="text-gray-800">{l.staffName}</b> → {l.salonName}（{SERVICE[l.service] ?? l.service}）・{REASON[l.reason] ?? l.reason}
                {l.memo && <span className="block text-gray-500">{l.memo}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
