'use client';

import { useEffect, useState } from 'react';
import { getCrmRoomQr } from '@/app/actions/crmConsent';
import { getCrmSettings, renameCrmRoom, saveCrmSettings } from '@/app/actions/crmSettings';
import QRCode from 'qrcode';
import { CRM_ALARM_SOUNDS, CRM_CONSENT_DEFAULT_BODY, CRM_CONSENT_DEFAULT_TITLE, CRM_END_LABEL, CRM_ROOM_COLORS, roomColor, CRM_TOGGLE_MAX, CRM_TOGGLE_OPTION_MAX, CRM_TOGGLE_OPTION_LEN, CRM_TOGGLE_TITLE_LEN, CRM_TOGGLE_COLORS, type CrmToggleColor, type CrmAlarm, type CrmEndType, type CrmSettings, type CrmToggle } from '@/app/lib/crm/types';
import { playAlarmOnce, unlockAlarmAudio } from '@/app/lib/crm/alarmSound';
import { CrmShell, useCrmAccess } from '../CrmShell';
import { safeAction, useCrmDirty } from '../CrmBase';
import { addCrmGroupConsentClause, CRM_GROUP_ALERT_SOURCE_LABEL, CRM_GROUP_CONSENT_MARK } from '@/lib/crmGroup';
import { ImportDialog } from '../ImportDialog';
import { CtiSettingsSection } from '../CtiSettingsSection';
import { MessageTemplatesSection } from '../MessageTemplatesSection';
import { StaffViewSection } from '../StaffViewSection';

// フクエスCRM「設定」（第548便・2026-09-19）。
// ★ スケジュールの時間軸の始まりと終わり・終わりの時刻の既定のバッジ（受まで／上がり）。
// ★ 時間軸は1時間単位。予約が範囲の外にあるときは、スケジュール側で自動で広げる（見落とさないため）。
// ★ 終わりは翌7時まで（予約の読み込み範囲が「その日0時〜翌7時」のため）。

function hourLabel(h: number): string {
  return h >= 24 ? `翌${h - 24}時` : `${h}時`;
}

export default function CrmSettingsPage() {
  const { access, adminSalonQuery } = useCrmAccess();
  return (
    <CrmShell access={access} adminSalonQuery={adminSalonQuery} current="settings">
      {(a) => <SettingsBody salonId={a.salonId} inGroup={a.inGroup} ctiOn={a.ctiOn} />}
    </CrmShell>
  );
}

const ALL_SETTING_TABS = [
  { key: 'display', label: '表示時間' },
  { key: 'endbadge', label: '終わりのバッジ' },
  { key: 'rooms', label: '待機場所（部屋）' },
  { key: 'staffview', label: 'スタッフ用ページ' }, // ★ 第2183便: 部屋の空き状況だけを見るページ（アロマメイ様）
  { key: 'toggles', label: '出勤情報の項目（追加）' },
  { key: 'alarms', label: '予約アラーム' },
  { key: 'cti', label: '着信ポップ' }, // ★ 第1688便: 端末の導入が始まるまで「準備中」。外すときは CtiSettingsSection の見出しも
  { key: 'messages', label: '連絡文のひな形' }, // ★ 第1947便
  { key: 'consent', label: '来店時の同意書（QR）' },
  { key: 'cast', label: '女子への公開' },
  { key: 'money', label: '金銭授受' },
  { key: 'import', label: 'データの取り込み' },
] as const;
type SettingTab = (typeof ALL_SETTING_TABS)[number]['key'];

function SettingsBody({ salonId, inGroup, ctiOn }: { salonId: number; inGroup: boolean; ctiOn: boolean }) {
  // ★ 第2061便: CTI を使わないお店には「着信ポップ」の設定を出さない
  const SETTING_TABS = ctiOn ? ALL_SETTING_TABS : ALL_SETTING_TABS.filter((t) => t.key !== 'cti');
  const [st, setSt] = useState<CrmSettings | null>(null);
  // ★ 第1228便: 読み込んだとき（または保存したとき）の設定。いまの st と違えば「未保存」
  const [savedSt, setSavedSt] = useState<CrmSettings | null>(null);
  const [delRoom, setDelRoom] = useState<string | null>(null); // ★ 点検（低 C-5）: 部屋の削除の1回目
  const dirty = !!st && !!savedSt && JSON.stringify(st) !== JSON.stringify(savedSt);
  useCrmDirty(dirty); // ★ 2026-10-09 点検#6: 上の帯のタブ・「画面を更新」でも聞く
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [newRoom, setNewRoom] = useState('');
  // ★ 第1232便: 名前を変えている部屋（null＝変えていない）と新しい名前
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const doRename = async () => {
    if (!renaming || !st) return;
    const to = renaming.to.trim();
    if (!to || to === renaming.from) { setRenaming(null); return; }
    if (dirty) { setErr('先に「保存する」を押してから、名前を変えてください（未保存の変更があります）'); return; }
    setRenameBusy(true); setErr(''); setMsg('');
    const r = await safeAction(renameCrmRoom(salonId, renaming.from, to));
    setRenameBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    // 変えたあとは読み直す（色・QR も新しい名前で出る）
    const rr = await getCrmSettings(salonId);
    if (rr.ok) { setSt(rr.settings); setSavedSt(rr.settings); }
    setRenaming(null);
    setMsg(`「${renaming.from}」を「${to}」に変えました（過去の出勤情報・QR・同意書もそろえました）`);
  };
  // 左のサイドバーで選んでいる項目（URL の #rooms などで覚える・第565便）
  const [tab, setTab] = useState<SettingTab>(() => {
    if (typeof window === 'undefined') return 'display';
    const h = window.location.hash.replace('#', '');
    return (SETTING_TABS.some((t) => t.key === h) ? h : 'display') as SettingTab;
  });
  // ★ スマホのドロワー（第635便）。開いている間は本文のスクロールを止める・Esc で閉じる
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [drawerOpen]);
  const pickTab = (k: SettingTab) => {
    setTab(k);
    try { window.history.replaceState(null, '', `#${k}`); } catch { /* 何もしない */ }
  };

  useEffect(() => {
    let alive = true;
    safeAction(getCrmSettings(salonId)).then((r) => {
      if (!alive) return;
      if (!r.ok) { setErr(r.error); return; }
      // ★ 同意書の題名・本文がどちらも空なら、初期の文面を入れておく（保存するまでは DB は変わらない・第562便）
      const s = r.settings;
      const init = !s.consentTitle.trim() && !s.consentBody.trim()
        ? { ...s, consentTitle: CRM_CONSENT_DEFAULT_TITLE, consentBody: CRM_CONSENT_DEFAULT_BODY }
        : s;
      setSt(init);
      setSavedSt(init);
    });
    return () => { alive = false; };
  }, [salonId]);

  if (!st) return <p className="p-10 text-center text-[14px] text-slate-400">{err || '読み込み中です…'}</p>;

  const startHours: number[] = [];
  for (let h = 6; h <= 30; h++) startHours.push(h);
  const endHours: number[] = [];
  for (let h = 7; h <= 31; h++) endHours.push(h);

  const save = async () => {
    setBusy(true); setErr(''); setMsg('');
    const r = await safeAction(saveCrmSettings(salonId, st));
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setMsg('保存しました');
    setSavedSt(st);
  };

  const sel = 'border border-slate-300 bg-white px-3 py-2 text-[15px] focus:border-indigo-400 focus:outline-none';

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-3 px-3 py-4 md:flex-row md:items-start md:gap-5">
      {/* ★ スマホ: 三本線＋いま開いている項目名。押すと左からドロワー（第635便・/mypage と同じ動き） */}
      <div className="flex items-center gap-2 border border-slate-200 bg-white px-2 py-2 md:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="設定のメニューを開く"
          aria-expanded={drawerOpen}
          className="p-1 text-indigo-600"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <button type="button" onClick={() => setDrawerOpen(true)} className="min-w-0 flex-1 truncate text-left text-[15px] font-black text-slate-800">
          {SETTING_TABS.find((t) => t.key === tab)?.label}
        </button>
      </div>
      {drawerOpen && (
        <div className="fixed inset-x-0 top-0 z-50 h-dvh md:hidden" role="dialog" aria-modal="true" aria-label="設定のメニュー">
          <button type="button" aria-label="メニューを閉じる" onClick={() => setDrawerOpen(false)} className="absolute inset-0 bg-black/40" />
          <nav
            aria-label="設定の項目"
            className="absolute inset-y-0 left-0 w-[280px] max-w-[85vw] overflow-y-auto overscroll-contain bg-white shadow-2xl [padding-bottom:calc(6rem+env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <span className="text-sm font-black text-slate-700">設定</span>
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="閉じる" className="p-1 text-slate-400 hover:text-slate-600">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            {SETTING_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => { pickTab(t.key); setDrawerOpen(false); }}
                aria-pressed={tab === t.key}
                className={`block w-full border-b border-l-4 border-b-slate-100 px-4 py-3.5 text-left text-[14px] font-bold ${
                  tab === t.key ? 'border-l-indigo-600 bg-indigo-50 text-indigo-700' : 'border-l-transparent text-slate-700'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      )}
      {/* 左のサイドバー（第565便・風俗CTIv2 の設定画面にならう）。PC だけ（スマホは上のドロワー・第635便） */}
      <nav className="hidden md:sticky md:top-3 md:flex md:w-[200px] md:flex-none md:flex-col md:gap-0 md:overflow-visible md:border md:border-slate-200 md:bg-white">
        {SETTING_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => pickTab(t.key)}
            className={`whitespace-nowrap px-3 py-2 text-left text-[14px] font-bold md:border-b md:border-slate-100 md:px-5 md:py-4 md:text-[15px] ${
              tab === t.key ? 'bg-indigo-50 text-indigo-700 md:border-l-4 md:border-l-indigo-600' : 'bg-white text-slate-700 hover:bg-slate-50 md:border-l-4 md:border-l-transparent'
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1">
      {tab === 'display' && (
      <section className="border border-slate-200 bg-white p-5">
        <h2 className="text-[17px] font-black text-slate-800">スケジュールの表示時間</h2>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <p className="mb-1 text-[12px] font-bold text-slate-500">開始時刻</p>
            <select className={sel} value={Math.floor(st.dayStartMin / 60)} onChange={(e) => setSt({ ...st, dayStartMin: Number(e.target.value) * 60 })}>
              {startHours.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
          </div>
          <span className="pb-2 text-slate-400">〜</span>
          <div>
            <p className="mb-1 text-[12px] font-bold text-slate-500">終了時刻</p>
            <select className={sel} value={Math.ceil(st.dayEndMin / 60)} onChange={(e) => setSt({ ...st, dayEndMin: Number(e.target.value) * 60 })}>
              {endHours.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
          </div>
        </div>
        <p className="mt-2 text-[13px] text-slate-400">終了時刻は翌7時まで選べます。締め・日報の「その日の分」は、表示時間に関係なく朝6時で区切ります。</p>
      </section>
      )}

      {tab === 'endbadge' && (
      <section className="mt-4 border border-slate-200 bg-white p-5">
        <h2 className="text-[17px] font-black text-slate-800">女子の終わりの時刻のバッジ（既定）</h2>
        <div className="mt-3 space-y-2">
          {(['accept', 'finish'] as CrmEndType[]).map((t) => (
            <label key={t} className="flex cursor-pointer items-center gap-2 text-[13px]">
              <input type="radio" className="h-4 w-4 accent-indigo-600" checked={st.defaultEndType === t} onChange={() => setSt({ ...st, defaultEndType: t })} />
              <span className={`border px-1.5 text-[12px] font-bold ${t === 'accept' ? 'border-orange-400 bg-orange-50 text-orange-700' : 'border-pink-400 bg-white text-pink-600'}`}>{CRM_END_LABEL[t]}</span>
              <span className="text-slate-600">{t === 'accept' ? '受付までの時刻（その時刻まで予約を受ける）' : 'この時刻で終わり'}</span>
            </label>
          ))}
        </div>
      </section>
      )}

      {tab === 'rooms' && (
      <section className="mt-4 border border-slate-200 bg-white p-5">
        <h2 className="text-[17px] font-black text-slate-800">待機場所（部屋）</h2>
        <p className="mt-1 text-[13px] text-slate-600">スケジュールで名前を押した「出勤情報」で選べます。選ぶと名前の下にバッジで出ます。色のマスを押すとバッジの色が変わります。</p>
        {st.rooms.length === 0 && <p className="mt-3 text-[13px] text-slate-400">まだありません</p>}
        <div className="mt-3 space-y-2">
          {st.rooms.map((r) => {
            const cur = st.roomColors[r] ?? 'navy';
            const c = roomColor(cur);
            return (
              <div key={r} className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-2">
                <span className="min-w-[64px] px-2 py-1 text-center text-[13px] font-bold" style={{ background: c.bg, color: c.fg, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.25)' }}>{r}</span>
                {/* ★ 第1232便: 名前を変える（その場でサーバーに保存。色・過去の出勤情報・QR・同意書の部屋名もそろえる） */}
                {renaming?.from === r ? (
                  <span className="flex items-center gap-1">
                    <input
                      autoFocus
                      value={renaming.to}
                      maxLength={30}
                      onChange={(e) => setRenaming({ from: r, to: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void doRename(); } if (e.key === 'Escape') setRenaming(null); }}
                      className="w-32 border border-indigo-400 bg-white px-2 py-1 text-[13px] focus:outline-none"
                      aria-label="新しい名前"
                    />
                    <button type="button" disabled={renameBusy} onClick={doRename} className="bg-indigo-600 px-2 py-1 text-[12px] font-bold text-white disabled:opacity-50">{renameBusy ? '変更中…' : '変更'}</button>
                    <button type="button" disabled={renameBusy} onClick={() => setRenaming(null)} className="px-1 text-[12px] font-bold text-slate-400 underline">やめる</button>
                  </span>
                ) : savedSt?.rooms.includes(r) ? (
                  <button type="button" onClick={() => setRenaming({ from: r, to: r })} className="text-[12px] font-bold text-indigo-600 underline">名前を変える</button>
                ) : null}
                <div className="flex flex-wrap gap-1">
                  {CRM_ROOM_COLORS.map((col) => (
                    <button
                      key={col.key}
                      type="button"
                      title={col.label}
                      aria-label={`${r}を${col.label}にする`}
                      onClick={() => setSt({ ...st, roomColors: { ...st.roomColors, [r]: col.key } })}
                      className={`h-6 w-6 border ${cur === col.key ? 'ring-2 ring-indigo-500 ring-offset-1' : 'border-slate-300'}`}
                      style={{ background: col.bg }}
                    />
                  ))}
                </div>
                {/* ★ 点検（低 C-5）: 削除は2回押し（1回目は赤字で「本当に削除」。保存するまで DB は変わらないが、一括保存なので誤削除に気づきにくい） */}
                {delRoom === r ? (
                  <button
                    type="button"
                    onClick={() => {
                      const rc = { ...st.roomColors };
                      delete rc[r];
                      setSt({ ...st, rooms: st.rooms.filter((x) => x !== r), roomColors: rc });
                      setDelRoom(null);
                    }}
                    className="ml-auto bg-rose-600 px-2 py-0.5 text-[12px] font-bold text-white"
                  >
                    本当に削除
                  </button>
                ) : (
                  <button type="button" onClick={() => setDelRoom(r)} className="ml-auto text-[12px] font-bold text-slate-400 underline">
                    削除
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-3 flex gap-2">
          <input
            value={newRoom}
            maxLength={30}
            onChange={(e) => setNewRoom(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newRoom.trim()) {
                e.preventDefault();
                if (!st.rooms.includes(newRoom.trim())) setSt({ ...st, rooms: [...st.rooms, newRoom.trim()] });
                setNewRoom('');
              }
            }}
            placeholder="例）B506"
            className="w-48 border border-slate-300 bg-white px-3 py-2 text-[14px] focus:border-indigo-400 focus:outline-none"
          />
          <button
            type="button"
            disabled={!newRoom.trim()}
            onClick={() => {
              if (!st.rooms.includes(newRoom.trim())) setSt({ ...st, rooms: [...st.rooms, newRoom.trim()] });
              setNewRoom('');
            }}
            className="border border-indigo-300 bg-indigo-50 px-3 text-[13px] font-bold text-indigo-700 disabled:opacity-40"
          >
            追加
          </button>
        </div>
        <p className="mt-2 text-[13px] text-slate-400">追加・削除のあとは、下の「保存する」を押してください。</p>
      </section>
      )}

      {tab === 'alarms' && (
      <section className="mt-4 border border-slate-200 bg-white p-5">
        <h2 className="text-[17px] font-black text-slate-800">予約アラーム</h2>
        <p className="mt-1 text-[13px] text-slate-600">
          予約の開始・終了の○分前に、スケジュール画面で音を鳴らし、その予約のカードを点滅させます。
          スケジュール画面を開いているときだけ鳴ります（開くたびに「アラームの音をONにする」を1回押してください）。キャンセルの予約では鳴りません。
        </p>
        {st.alarms.length === 0 && <p className="mt-3 text-[13px] text-slate-400">アラームはありません（鳴らしません）</p>}
        <div className="mt-3 space-y-2">
          {st.alarms.map((a, i) => {
            const upd = (p: Partial<CrmAlarm>) => setSt({ ...st, alarms: st.alarms.map((x, j) => (j === i ? { ...x, ...p } : x)) });
            return (
              <div key={i} className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-2 text-[13px]">
                <select className="border border-slate-300 bg-white px-2 py-1.5" value={a.on} onChange={(e) => upd({ on: e.target.value === 'end' ? 'end' : 'start' })}>
                  <option value="start">予約開始</option>
                  <option value="end">予約終了</option>
                </select>
                <input className="w-16 border border-slate-300 px-2 py-1.5 text-right" inputMode="numeric" value={a.min} onChange={(e) => upd({ min: Math.min(120, Number(e.target.value.replace(/[^0-9]/g, '')) || 0) })} />
                <span>分前に</span>
                <input className="w-16 border border-slate-300 px-2 py-1.5 text-right" inputMode="numeric" value={a.sec} onChange={(e) => upd({ sec: Math.min(300, Number(e.target.value.replace(/[^0-9]/g, '')) || 0) })} />
                <span>秒</span>
                <select className="border border-slate-300 bg-white px-2 py-1.5" value={a.sound} onChange={(e) => upd({ sound: Number(e.target.value) })}>
                  {CRM_ALARM_SOUNDS.map((n) => <option key={n} value={n}>アラーム{n}</option>)}
                </select>
                <button type="button" onClick={async () => { if (await unlockAlarmAudio()) playAlarmOnce(a.sound); }} className="border border-slate-300 bg-white px-2 py-1 text-[12px] font-bold text-slate-600">▶ 試しに鳴らす</button>
                <button type="button" onClick={() => setSt({ ...st, alarms: st.alarms.filter((_, j) => j !== i) })} className="ml-auto text-[12px] font-bold text-slate-400 underline">削除</button>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          disabled={st.alarms.length >= 10}
          onClick={() => setSt({ ...st, alarms: [...st.alarms, { on: 'start', min: 5, sec: 30, sound: 1 }] })}
          className="mt-3 border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-[13px] font-bold text-indigo-700 disabled:opacity-40"
        >
          ＋ アラームを追加
        </button>
        <p className="mt-2 text-[13px] text-slate-400">「○分前」は0〜120分、鳴らす秒数は5〜300秒です。変えたあとは、下の「保存する」を押してください。</p>
      </section>
      )}

      {tab === 'consent' && (
      <section className="mt-4 border border-slate-200 bg-white p-5">
        <h2 className="text-[17px] font-black text-slate-800">来店時の同意書（QR）</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
          各部屋に置いた QR コードをお客様（か女子・お店のタブレット）が読むと、この文面が出ます。
          最後の「上記の内容をすべて了承します」に☑を入れ、指でサインして送信すると、その部屋のいまの予約に「了承済」とサインが記録されます。
          ★ スケジュールで名前を押した「出勤情報」で、その日の待機場所（部屋）を選んでおいてください（部屋から予約を探すため）。
        </p>
        <label className="mt-3 flex cursor-pointer items-center gap-2 text-[13px] font-bold">
          <input type="checkbox" className="h-5 w-5 accent-indigo-600" checked={st.consentEnabled} onChange={(e) => setSt({ ...st, consentEnabled: e.target.checked })} />
          同意書を使う
        </label>
        <p className="mb-1 mt-3 text-[12px] font-bold text-slate-500">題名（任意）</p>
        <input
          value={st.consentTitle}
          maxLength={60}
          onChange={(e) => setSt({ ...st, consentTitle: e.target.value })}
          placeholder="例）ご利用にあたっての注意事項"
          className="w-full border border-slate-300 bg-white px-3 py-2 text-[14px]"
        />
        <p className="mb-1 mt-3 text-[12px] font-bold text-slate-500">本文</p>
        <textarea
          value={st.consentBody}
          maxLength={8000}
          onChange={(e) => setSt({ ...st, consentBody: e.target.value })}
          placeholder={'例）\n・18歳未満の方はご利用いただけません\n・セラピストへの過度な接触は禁止です\n・…'}
          className="min-h-[220px] w-full border border-slate-300 bg-white px-3 py-2 text-[14px] leading-relaxed"
        />
        <div className="mt-1 flex items-center gap-2">
          <ResetConsentButton onReset={() => setSt({ ...st, consentTitle: CRM_CONSENT_DEFAULT_TITLE, consentBody: CRM_CONSENT_DEFAULT_BODY })} />
          <p className="ml-auto text-[11px] text-slate-400">{st.consentBody.length}/8000</p>
        </div>
        {/* ★ 第1327便: グループ・提携店で共有する店だけに出す（同意書に、共有の文を足す）。★ 押したときだけ足す。保存は店が押す */}
        {inGroup && <GroupConsentBox body={st.consentBody} onChange={(body) => setSt({ ...st, consentBody: body })} />}
        <p className="mt-1 text-[13px] leading-relaxed text-slate-400">
          最初に入っている文面はひな形です。お店に合わせて自由に書き換えてください（書き換えたあとは下の「保存する」）。
          内容が法的に十分かどうかは、必要に応じて専門家にご確認ください。
        </p>

        <p className="mt-3 text-[13px] font-bold text-slate-700">部屋ごとの QR コード</p>
        {st.rooms.length === 0 ? (
          <p className="mt-1 text-[13px] text-slate-400">上の「待機場所（部屋）」を追加して保存すると、ここに部屋ごとの QR が出ます。</p>
        ) : (
          <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {/* ★ 第1228便: まだ保存していない部屋は QR を出さない（押すと「設定にありません」になっていた） */}
            {st.rooms.map((r) => savedSt?.rooms.includes(r)
              ? <RoomQr key={r} salonId={salonId} room={r} />
              : <p key={r} className="border border-dashed border-slate-300 px-3 py-2 text-[13px] text-slate-500">{r}：保存すると QR を出せます</p>)}
          </div>
        )}
      </section>
      )}

      {tab === 'toggles' && <ToggleSection toggles={st.customToggles} onChange={(customToggles) => setSt({ ...st, customToggles })} />}

      {tab === 'cast' && (
        <section className="border border-slate-200 bg-white p-5">
          <h2 className="text-[17px] font-black text-slate-800">女子への公開</h2>
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-[13px] font-bold">
            <input type="checkbox" className="h-5 w-5 accent-indigo-600" checked={st.castPayEnabled} onChange={(e) => setSt({ ...st, castPayEnabled: e.target.checked })} />
            女子にスケジュールを見せる
          </label>
          {/* ★ 第2060便（ラビリンス様のご要望）: 予約の料金の内訳と合計を女子に見せる。既定 OFF */}
          <label className={`mt-3 flex cursor-pointer items-center gap-2 text-[13px] font-bold ${st.castPayEnabled ? '' : 'opacity-40'}`}>
            <input type="checkbox" className="h-5 w-5 accent-indigo-600" disabled={!st.castPayEnabled} checked={st.castPayEnabled && st.castPriceEnabled} onChange={(e) => setSt({ ...st, castPriceEnabled: e.target.checked })} />
            女子に予約の料金を見せる（コース・指名・延長・オプション・割引の金額と、お客様から受け取る合計）
          </label>
          <p className="mt-2 text-[13px] leading-relaxed text-slate-600">
            ON にすると、女子本人のページ（/cast）に「スケジュール」タブが出て、<b>自分の出勤と予約</b>をタイムラインで見られます（日付を切り替えられます）。
            左の枠にはその日の待機場所（部屋）、予約には時間・お客様の名前・コースを出します。
            報酬はその日の合計だけを出します（予約ごとの報酬は出しません。料金は、上の「女子に予約の料金を見せる」を ON にしたときだけ出します）。お客様の電話番号・お店のメモ・スケジュールのメモ・ほかの女子の予定は見せません。
          </p>
          <p className="mt-1 text-[13px] text-slate-400">変えたあとは、下の「保存する」を押してください。</p>
        </section>
      )}

      {/* ★ 第1415便（カッキーさん）: 金銭授受を使うか／受領が未入力の予約を「女子が受領」とみなすか */}
      {tab === 'money' && (
        <section className="space-y-4 border border-slate-200 bg-white p-5">
          <h2 className="text-[17px] font-black text-slate-800">金銭授受</h2>
          <div>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] font-bold">
              <input type="checkbox" className="h-5 w-5 accent-indigo-600" checked={st.moneyEnabled} onChange={(e) => setSt({ ...st, moneyEnabled: e.target.checked })} />
              金銭授受を使う
            </label>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
              OFF にすると、「金銭授受」のタブと、報酬確定の画面の「精算」の欄を出しません。予約の「未受領」の表示・締め作業の未受領と未精算の注意も出しません。
              精算を毎日その場で済ませていて、記録が要らないお店向けです。記録したものは消えません（ON に戻すと、また見られます）。
            </p>
          </div>
          <div className={st.moneyEnabled ? '' : 'opacity-50'}>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] font-bold">
              <input type="checkbox" className="h-5 w-5 accent-indigo-600" disabled={!st.moneyEnabled} checked={!!st.autoReceivedFrom} onChange={(e) => setSt({ ...st, autoReceivedFrom: e.target.checked ? (st.autoReceivedFrom ?? 'on') : null })} />
              受領が未入力の予約は「女子が受領」とみなす
            </label>
            <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
              お客様が女子に直接お支払いするお店向けです。予約ごとに「受領」を選ばなくても、料金を女子が受け取ったものとして残高を数えます。
              支払いが<b>カード・PayPay</b>の分は「お店が受領」として数えます（現金とカードに分けた予約は、現金の分だけ女子が受領）。
              「受領」を選んだ予約は、選んだとおりに数えます。
            </p>
            <p className="mt-1 text-[13px] text-slate-500">
              {st.autoReceivedFrom && st.autoReceivedFrom !== 'on'
                ? `${st.autoReceivedFrom.replaceAll('-', '/')} の営業日から先の予約に効いています（それより前の残高は変えていません）。`
                : 'ON にして保存した日（今日の営業日）から先の予約に効きます。それより前の残高は変わりません。'}
            </p>
          </div>
          <p className="text-[13px] text-slate-400">変えたあとは、下の「保存する」を押してください。</p>
        </section>
      )}

      {tab === 'cti' && ctiOn && <CtiSettingsSection salonId={salonId} />}
      {tab === 'messages' && <MessageTemplatesSection salonId={salonId} />}
      {tab === 'staffview' && <StaffViewSection salonId={salonId} />}
      {tab === 'import' && <ImportSection salonId={salonId} />}

      {/* ★ 保存ボタンは画面の下についてくる（第564便） */}
      {/* ★ 第1228便: 「データの取り込み」でも、未保存の変更があるときは保存バーを出す（前は隠れていて、そのまま移ると編集が消えた） */}
      <div className={`sticky bottom-0 z-20 -mx-3 mt-4 border-t border-slate-200 bg-white/95 px-3 pb-3 pt-2 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] backdrop-blur ${(tab === 'import' || tab === 'cti' || tab === 'messages' || tab === 'staffview') && !dirty ? 'hidden' : ''}`}>
        {err && <p className="mb-2 text-[13px] font-bold text-rose-600">{err}</p>}
        {msg && !dirty && <p className="mb-2 text-[13px] font-bold text-emerald-700">{msg}</p>}
        {dirty && <p className="mb-2 text-[13px] font-bold text-amber-700">まだ保存していない変更があります</p>}
        <button type="button" disabled={busy} onClick={save} className="w-full bg-indigo-600 py-3 text-[15px] font-bold text-white disabled:opacity-50">
          {busy ? '保存中…' : '保存する'}
        </button>
      </div>
      </div>
    </div>
  );
}

// 部屋ごとの QR（第560便・第561便）。★ 使える QR はいつも1つ。作り直しても「一つ前の QR に戻す」で戻せる
//   （アクリル板などで外注したときに、うっかり作り直しても作ったものが無駄にならないように）。
function RoomQr({ salonId, room }: { salonId: number; room: string }) {
  const [img, setImg] = useState('');
  const [url, setUrl] = useState('');
  const [createdAt, setCreatedAt] = useState('');
  const [prevAt, setPrevAt] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [sure, setSure] = useState<'' | 'regenerate' | 'revert'>('');
  const [busy, setBusy] = useState(false);
  const day = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' }).format(new Date(iso));

  const run = async (action: 'get' | 'regenerate' | 'revert') => {
    setBusy(true); setErr(''); setMsg('');
    const r = await safeAction(getCrmRoomQr(salonId, room, action));
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setUrl(r.url);
    setCreatedAt(r.createdAt);
    setPrevAt(r.prevCreatedAt);
    setImg(await QRCode.toDataURL(r.url, { width: 480, margin: 2, errorCorrectionLevel: 'M' }));
    setSure('');
    if (action === 'regenerate') setMsg('新しい QR にしました。前の QR は使えません。');
    if (action === 'revert') setMsg(`一つ前の QR（${day(r.createdAt)} 作成）に戻しました。`);
  };

  // ★ 第1440便: 開いた QR を閉じて「QRコードを出す」に戻す（画面の表示だけ。QR そのものは変わらない）
  const close = () => { setImg(''); setUrl(''); setSure(''); setMsg(''); setErr(''); };

  const printIt = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    const esc = room.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch] as string));
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc}</title></head><body style="text-align:center;font-family:sans-serif;padding:24px"><p style="font-size:20px;font-weight:bold">ご来店時にこちらを読み取ってください</p><img src="${img}" style="width:300px;height:300px"><p style="font-size:14px;color:#555">${esc}</p><script>window.onload=function(){window.print()}<\/script></body></html>`);
    w.document.close();
  };

  return (
    <div className="border border-slate-200 p-3 text-center">
      <div className="relative">
        <p className="text-[14px] font-black text-slate-800">{room}</p>
        {img && (
          <button type="button" onClick={close} aria-label="閉じる" title="閉じる"
            className="absolute -right-1 -top-1 flex h-7 w-7 items-center justify-center text-[20px] font-bold leading-none text-slate-500 hover:text-slate-800">×</button>
        )}
      </div>
      {!img ? (
        <button type="button" disabled={busy} onClick={() => run('get')} className="mt-2 border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-[13px] font-bold text-indigo-700 disabled:opacity-50">
          QRコードを出す
        </button>
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={img} alt={`${room}のQRコード`} className="mx-auto mt-2 h-[160px] w-[160px]" />
          <p className="mt-1 text-[12px] font-bold text-slate-600">この QR の作成日：{day(createdAt)}（いま使えるのはこれだけ）</p>
          <p className="mt-0.5 break-all text-[10px] text-slate-400">{url}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={printIt} className="bg-indigo-600 px-3 py-1.5 text-[12px] font-bold text-white">印刷用に開く</button>
            <a href={img} download={`QR_${room}.png`} className="border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-600">画像を保存</a>
            {/* ★ 第1440便（カッキーさん）: 閉じ方が分からず「作り直す」を押してしまわないよう、閉じるボタンを置く（QR は変わらない・出し直せる） */}
            <button type="button" onClick={close} className="border-2 border-slate-700 bg-white px-4 py-1.5 text-[12px] font-bold text-slate-800">閉じる</button>
            <button type="button" onClick={() => setSure(sure === 'regenerate' ? '' : 'regenerate')} className="border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-500">作り直す</button>
            {prevAt && (
              <button type="button" onClick={() => setSure(sure === 'revert' ? '' : 'revert')} className="border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-500">
                一つ前の QR に戻す（{day(prevAt)} 作成）
              </button>
            )}
          </div>
          {sure === 'regenerate' && (
            <div className="mt-2 border border-rose-300 bg-rose-50 p-2 text-left text-[13px] leading-relaxed text-rose-700">
              作り直すと、今の QR コード（{day(createdAt)} 作成）は<b>すぐに使えなくなります</b>。印刷した紙や、アクリル板などで作ったものも読めなくなります。
              間違えた場合は「一つ前の QR に戻す」で戻せます。
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={busy} onClick={() => run('regenerate')} className="bg-rose-600 px-3 py-1.5 font-bold text-white disabled:opacity-50">本当に作り直す</button>
                <button type="button" onClick={() => setSure('')} className="border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-600">やめる</button>
              </div>
            </div>
          )}
          {sure === 'revert' && prevAt && (
            <div className="mt-2 border border-amber-300 bg-amber-50 p-2 text-left text-[13px] leading-relaxed text-amber-800">
              一つ前の QR（{day(prevAt)} 作成）が使えるようになり、今の QR（{day(createdAt)} 作成）は使えなくなります。もう一度押せば、また入れ替わります。
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={busy} onClick={() => run('revert')} className="bg-amber-600 px-3 py-1.5 font-bold text-white disabled:opacity-50">一つ前に戻す</button>
                <button type="button" onClick={() => setSure('')} className="border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-600">やめる</button>
              </div>
            </div>
          )}
          {msg && <p className="mt-1 text-[12px] font-bold text-emerald-700">{msg}</p>}
        </>
      )}
      {err && <p className="mt-1 text-[12px] font-bold text-rose-600">{err}</p>}
    </div>
  );
}

// 同意書を初期の文面に戻す（第562便）。★ 押しただけでは保存しない（下の「保存する」で保存）
// グループ・提携店で NG・要注意を共有する店の同意書に、共有の文を足す（第1327便・カッキーさん）。
// ★ 店が自分で直した同意書を、こちらで勝手に書き換えない。ボタンを押したときだけ足し、そのあと店が「保存する」を押す。
// ★ 文を足す前にサインしたお客様には、この同意は効かない（サインした時の文の写しを残しているため）。
function GroupConsentBox({ body, onChange }: { body: string; onChange: (body: string) => void }) {
  const [msg, setMsg] = useState('');
  const has = body.includes(CRM_GROUP_CONSENT_MARK);
  const add = () => {
    const r = addCrmGroupConsentClause(body);
    if (!r.ok) {
      setMsg(r.reason === 'already' ? 'もう入っています。' : '8000字をこえるので、足せません。本文を短くしてから、もう一度押してください。');
      return;
    }
    onChange(r.body);
    setMsg(
      (r.number != null ? `${r.number}番として足しました。` : '本文の終わりに足しました。')
      + (r.fixedPurpose ? '「個人情報は〜のみに使用します」の文も、食い違わないように直しました。' : '本文に「個人情報は〜のためにのみ使用します」のような文があれば、食い違わないように直してください。')
      + '内容を確かめて、下の「保存する」を押してください。',
    );
  };
  return (
    <div className="mt-3 border border-indigo-200 bg-indigo-50 p-3">
      <p className="text-[13px] font-bold text-slate-700">{CRM_GROUP_ALERT_SOURCE_LABEL}との共有についての文</p>
      <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
        NG・要注意のお客様を{CRM_GROUP_ALERT_SOURCE_LABEL}で共有するには、お客様にあらかじめ知らせておく必要があります。同意書に、共有についての文を入れてください。文を足す前にサインされたお客様には、この同意は当たりません。
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {has ? (
          <span className="bg-emerald-100 px-2 py-1 text-[12px] font-bold text-emerald-700">共有についての文が入っています</span>
        ) : (
          <>
            <span className="bg-amber-100 px-2 py-1 text-[12px] font-bold text-amber-800">まだ入っていません</span>
            <button type="button" onClick={add} className="border border-indigo-400 bg-white px-3 py-1 text-[13px] font-bold text-indigo-700">共有についての文を足す</button>
          </>
        )}
      </div>
      {msg && <p className="mt-2 text-[12px] font-bold leading-relaxed text-indigo-800">{msg}</p>}
    </div>
  );
}

function ResetConsentButton({ onReset }: { onReset: () => void }) {
  const [sure, setSure] = useState(false);
  return sure ? (
    <span className="flex items-center gap-2 text-[12px]">
      <span className="font-bold text-rose-600">いまの題名と本文が、初期の文面に置き換わります</span>
      <button type="button" onClick={() => { onReset(); setSure(false); }} className="bg-rose-600 px-2 py-1 font-bold text-white">戻す</button>
      <button type="button" onClick={() => setSure(false)} className="border border-slate-300 bg-white px-2 py-1 font-bold text-slate-600">やめる</button>
    </span>
  ) : (
    <button type="button" onClick={() => setSure(true)} className="border border-slate-300 bg-white px-2 py-1 text-[12px] font-bold text-slate-600">初期の文面に戻す</button>
  );
}

// 出勤情報の自由項目（第597便）。★ 題名と選択肢を自由に作れる・最大2つ。
// ★ スケジュールで名前を押した「出勤情報」に選択肢のボタンが並ぶ（1つだけ選ぶ）。選んだものは名前の下にもバッジで出る。
function newToggleId(): string {
  return Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, '') || 't' + Date.now().toString(36).slice(-6);
}
function ToggleSection({ toggles, onChange }: { toggles: CrmToggle[]; onChange: (t: CrmToggle[]) => void }) {
  const upd = (i: number, patch: Partial<CrmToggle>) => onChange(toggles.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const input = 'border border-slate-300 bg-white px-3 py-2 text-[14px] focus:border-indigo-400 focus:outline-none';
  return (
    <section className="border border-slate-200 bg-white p-5">
      <h2 className="text-[17px] font-black text-slate-800">出勤情報の項目（追加）</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
        題名と選択肢を自由に作れます（{CRM_TOGGLE_MAX}つまで）。スケジュールで名前を押した「出勤情報」に選択肢のボタンが並び、1つ選べます（もう一度押すと外れます）。
        選んだ選択肢は、スケジュールの名前の下にも小さく出ます（題名は出しません）。例）掛け持ち出勤　A・B・C
      </p>
      <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
        選択肢ごとに<b>予約の背景の色</b>（なし・黄・緑）を決められます。その選択肢を選んだ日は、その女子の予約が選んだ色になります。
      </p>
      <div className="mt-3 space-y-4">
        {toggles.map((t, i) => (
          <div key={t.id} className="border border-slate-200 p-3">
            <div className="flex items-center gap-2">
              <p className="text-[12px] font-bold text-slate-500">項目{i + 1}の題名</p>
              <button type="button" onClick={() => onChange(toggles.filter((_, j) => j !== i))} className="ml-auto text-[12px] font-bold text-slate-400 underline">この項目を削除</button>
            </div>
            <input className={`${input} mt-1 w-full`} value={t.title} maxLength={CRM_TOGGLE_TITLE_LEN} placeholder="例）掛け持ち出勤" onChange={(e) => upd(i, { title: e.target.value })} />
            <p className="mb-1 mt-3 text-[12px] font-bold text-slate-500">選択肢（{CRM_TOGGLE_OPTION_LEN}文字まで・{CRM_TOGGLE_OPTION_MAX}個まで）</p>
            <div className="flex flex-wrap items-center gap-2">
              {t.options.map((o, k) => (
                <span key={k} className="flex items-center border border-slate-300 bg-white">
                  <input
                    className="w-24 px-2 py-1.5 text-[14px] focus:outline-none"
                    value={o}
                    maxLength={CRM_TOGGLE_OPTION_LEN}
                    placeholder={['A', 'B', 'C'][k] ?? ''}
                    onChange={(e) => {
                      // ★ 色は選択肢の文字で覚えるので、文字を変えたら色も付け替える（第638便）
                      const nv = e.target.value;
                      const colors = { ...(t.colors ?? {}) };
                      const c = colors[o];
                      delete colors[o];
                      if (c && nv) colors[nv] = c;
                      upd(i, { options: t.options.map((x, m) => (m === k ? nv : x)), colors });
                    }}
                  />
                  <select
                    aria-label="予約の背景の色"
                    value={t.colors?.[o] ?? ''}
                    disabled={!o.trim()}
                    onChange={(e) => {
                      const colors = { ...(t.colors ?? {}) };
                      if (e.target.value) colors[o] = e.target.value as CrmToggleColor; else delete colors[o];
                      upd(i, { colors });
                    }}
                    className="border-l border-slate-300 px-1 py-1.5 text-[13px] disabled:opacity-40"
                    style={{ background: CRM_TOGGLE_COLORS.find((c) => c.key === t.colors?.[o])?.bg ?? '#fff' }}
                  >
                    <option value="">色なし</option>
                    {CRM_TOGGLE_COLORS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                  <button type="button" aria-label="この選択肢を消す" onClick={() => { const colors = { ...(t.colors ?? {}) }; delete colors[o]; upd(i, { options: t.options.filter((_, m) => m !== k), colors }); }} className="px-2 text-[14px] font-bold text-slate-400">×</button>
                </span>
              ))}
              <button
                type="button"
                disabled={t.options.length >= CRM_TOGGLE_OPTION_MAX}
                onClick={() => upd(i, { options: [...t.options, ''] })}
                className="border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-[13px] font-bold text-indigo-700 disabled:opacity-40"
              >
                ＋ 選択肢
              </button>
            </div>
          </div>
        ))}
      </div>
      {toggles.length < CRM_TOGGLE_MAX && (
        <button
          type="button"
          onClick={() => onChange([...toggles, { id: newToggleId(), title: '', options: ['', '', ''] }])}
          className="mt-3 border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-[13px] font-bold text-indigo-700"
        >
          ＋ 項目を追加
        </button>
      )}
      <p className="mt-2 text-[13px] leading-relaxed text-slate-400">
        空の選択肢は保存のときに外れます。題名を変えても、これまでに選んだ内容はそのまま残ります（選択肢の文字を変えたときは、その選択肢を選んでいた日の表示が消えます）。変えたあとは、下の「保存する」を押してください。
      </p>
    </section>
  );
}

// ★ 第596便: 設定の「データの書き出し」は外した（カッキーさんの指示）。★ サーバー側の exportCrmCsv（actions/crmTerms.ts）は残してある
//   （規約 第7条3「サービスをやめるときは店舗データを書き出す手段を用意する」のため）。戻すときは第569〜578便の ExportSection を git から戻す。

// データの取り込み（第579便）。★ 最初の1回くらいしか使わないので設定の一番下に置く
function ImportSection({ salonId }: { salonId: number }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <section className="border border-slate-200 bg-white p-5">
      <h2 className="text-[17px] font-black text-slate-800">データの取り込み</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
        お客様の名前と電話番号を、ファイルからまとめて顧客台帳に入れます。使い始めるときの1回だけの作業です。
        スマホの連絡先（.vcf）や Excel の CSV が読めます。
        電話番号が同じお客様は重複して作りません。分類・メモ・予約は取り込みません。
      </p>
      <button type="button" onClick={() => { setDone(false); setOpen(true); }} className="mt-3 bg-indigo-600 px-4 py-2 text-[14px] font-bold text-white">
        取り込みを始める
      </button>
      {done && <p className="mt-2 text-[13px] font-bold text-emerald-700">取り込みました。顧客台帳で確かめてください。</p>}
      {open && <ImportDialog salonId={salonId} onClose={() => setOpen(false)} onDone={() => setDone(true)} />}
    </section>
  );
}
