'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminAddOpsStaff, adminListOpsStaff, adminRenameOpsStaff, adminResetStaffPin, adminSetOpsStaffActive, adminSetOpsStaffHidden, type OpsStaffLogRow, type OpsStaffRow } from '@/app/actions/opsStaff';
import { AdminHelp } from '@/app/components/AdminHelp';
import { STAFF_PIN_HOURS } from '@/lib/staffPin';
import { OPS_STAFF_ITEMS, type OpsStaffItem } from '@/lib/opsStaffItems';

const INPUT = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm';
const REASON: Record<string, string> = { request: 'お店から頼まれた', trouble: '不具合を調べる' };
const SERVICE: Record<string, string> = { crm: 'CRM', conecf: 'コネックエフ', mypage: 'マイページ' };
const dt = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

// ★ 第2162便: 人ごとに出す項目のチェック（付いている＝出す）
function ItemChecks({ hidden, disabled, onChange }: { hidden: OpsStaffItem[]; disabled: boolean; onChange: (h: OpsStaffItem[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {OPS_STAFF_ITEMS.map((it) => {
        const on = !hidden.includes(it.id);
        return (
          <label key={it.id} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold ${on ? 'border-pink-300 bg-pink-50 text-pink-700' : 'border-gray-200 bg-white text-gray-400'} ${disabled ? 'opacity-50' : ''}`}>
            <input type="checkbox" checked={on} disabled={disabled} className="h-4 w-4 accent-pink-500"
              onChange={() => onChange(on ? [...hidden, it.id] : hidden.filter((x) => x !== it.id))} />
            {it.label}
          </label>
        );
      })}
    </div>
  );
}

// /admin「運営スタッフ」（第2142便・2026-12-20・カッキーさん）。足す・止める・入った記録を見る。
export default function OpsStaffManager({ onToast }: { onToast: (m: string) => void }) {
  const [staff, setStaff] = useState<OpsStaffRow[] | null>(null);
  const [logs, setLogs] = useState<OpsStaffLogRow[]>([]);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [newHidden, setNewHidden] = useState<OpsStaffItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // ★ 第2170便: 名前を変えている人（user_id）と、入力中の名前
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState('');

  const load = useCallback(async () => {
    const r = await adminListOpsStaff();
    if (!r.ok) { setError(r.error); return; }
    setStaff(r.staff); setLogs(r.logs); setError('');
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- 開いたときに1回読む
  useEffect(() => { void load(); }, [load]);

  const add = async () => {
    setBusy(true);
    const r = await adminAddOpsStaff({ email, name, hidden: newHidden });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setEmail(''); setName(''); setNewHidden([]);
    onToast('運営スタッフを追加しました');
    await load();
  };
  const rename = async (s: OpsStaffRow) => {
    setBusy(true);
    const r = await adminRenameOpsStaff({ userId: s.userId, name: newName });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setRenaming(null); setError('');
    onToast(`${s.name} さんの名前を「${newName.trim()}」に変えました`);
    await load();
  };
  const setHidden = async (s: OpsStaffRow, hidden: OpsStaffItem[]) => {
    setBusy(true);
    const r = await adminSetOpsStaffHidden({ userId: s.userId, hidden });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setError('');
    setStaff((list) => (list ?? []).map((x) => (x.userId === s.userId ? { ...x, hidden } : x)));
    onToast(`${s.name} さんに出す項目を変えました`);
  };
  const resetPin = async (s: OpsStaffRow) => {
    if (!window.confirm(`${s.name} さんの4つの数字をリセットします。次に開いたとき、ご本人が決め直します。`)) return;
    setBusy(true);
    const r = await adminResetStaffPin({ userId: s.userId });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    onToast(`${s.name} さんの数字をリセットしました`);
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
          `スタッフは、初めて /staff を開いたときに自分で4つの数字を決めます（1人ずつ別・${STAFF_PIN_HOURS}時間で入れ直し・5回まちがえると15分入れません）。忘れたときは「数字をリセット」を押してください。決めた数字は、ここにも出ません。`,
          '名前の下のチェックで、その人に出す項目を選べます。外した項目は、次の操作からすぐ使えなくなります。求人を外すと、マイページのフクエスワークも使えません。',
          '「止める」を押すと、次の操作からすぐ使えなくなります。',
        ]}
      />
      {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">{error}</p>}

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
        <label className="min-w-[160px] flex-1"><span className="mb-1 block text-[11px] font-bold text-gray-500">名前</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={INPUT} /></label>
        <label className="min-w-[220px] flex-[2]"><span className="mb-1 block text-[11px] font-bold text-gray-500">会員登録したメールアドレス</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" className={INPUT} /></label>
        <div className="basis-full"><span className="mb-1 block text-[11px] font-bold text-gray-500">出す項目</span>
          <ItemChecks hidden={newHidden} disabled={busy} onChange={setNewHidden} /></div>
        <button type="button" onClick={() => void add()} disabled={busy || !email.trim() || !name.trim()} className="rounded-lg bg-pink-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">追加する</button>
      </div>

      {staff === null ? <p className="text-xs text-gray-400">{error ? '' : '読み込み中…'}</p> : staff.length === 0 ? <p className="text-xs text-gray-400">まだいません。</p> : (
        <ul className="space-y-2">
          {staff.map((s) => (
            <li key={s.userId} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
              <div className="min-w-0 flex-1 basis-[180px]">
                {renaming === s.userId ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={40} autoFocus
                      onKeyDown={(e) => { if (e.key === 'Enter' && newName.trim()) void rename(s); if (e.key === 'Escape') setRenaming(null); }}
                      className="w-44 rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm" />
                    <button type="button" onClick={() => void rename(s)} disabled={busy || !newName.trim() || newName.trim() === s.name} className="rounded-lg bg-pink-500 px-3 py-1 text-xs font-bold text-white disabled:opacity-40">保存</button>
                    <button type="button" onClick={() => setRenaming(null)} disabled={busy} className="px-1 text-xs text-gray-500 underline">やめる</button>
                  </div>
                ) : (
                  <p className="flex items-center gap-2 text-sm font-bold text-gray-800">
                    {s.name}
                    <button type="button" onClick={() => { setRenaming(s.userId); setNewName(s.name); }} disabled={busy} className="text-[11px] font-normal text-pink-600 underline disabled:opacity-50">名前を変える</button>
                  </p>
                )}
                <p className="break-all text-[11px] text-gray-500">{s.email}</p>
              </div>
              <span className={`text-xs font-bold ${s.isActive ? 'text-emerald-700' : 'text-gray-400'}`}>{s.isActive ? '使えます' : `止めています${s.stoppedAt ? `（${dt(s.stoppedAt)}）` : ''}`}</span>
              {s.hasPin ? (
                <button type="button" onClick={() => void resetPin(s)} disabled={busy} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-bold text-gray-600 disabled:opacity-50">数字をリセット</button>
              ) : <span className="text-xs text-gray-400">数字はまだ</span>}
              <button type="button" onClick={() => void toggle(s)} disabled={busy}
                className={`rounded-lg border px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${s.isActive ? 'border-rose-200 text-rose-600' : 'border-emerald-200 text-emerald-700'}`}>{s.isActive ? '止める' : '再開する'}</button>
              <div className="basis-full"><ItemChecks hidden={s.hidden} disabled={busy} onChange={(h) => void setHidden(s, h)} /></div>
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
