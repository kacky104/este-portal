'use client';

// エステ魂【オプション】を使えるようにする店（運営・第1799便・2026-11-09）。
// ★ ON にした店だけ、コネックエフのメニューに「エステ魂オプション」が出る（店舗様が自動の ON/OFF と時間を決める）。
// ★ OFF にすると、その店の自動も止める（auto=false）。

import { useEffect, useState } from 'react';
import { adminGetEsutamaOptions, adminSetEsutamaOption, adminGetEsutamaPosts, adminSetEsutamaPost } from '@/app/actions/conecfEsutamaOptions';
import { adminGetZenkokuOptions, adminSetZenkokuOption } from '@/app/actions/conecfZenkokuOptions';
import { adminGetEsutamaNote, adminSetEsutamaNote } from '@/app/actions/conecfEsutamaNotes';
import { adminGetEkichikaMovies, adminSetEkichikaMovies } from '@/app/actions/conecfEkichikaMovies';
import { adminGetEkichikaMagazines, adminSetEkichikaMagazines } from '@/app/actions/conecfEkichikaMagazines';
import { adminGetEkichikaRankImages, adminSetEkichikaRankImages } from '@/app/actions/conecfEkichikaRankImages';
import { adminGetVanillaBlog, adminSetVanillaBlog } from '@/app/actions/conecfVanillaBlog';
import { adminGetJob109Bump, adminSetJob109Bump } from '@/app/actions/conecfJob109Bump';
import { adminGetSuguru, adminSetSuguru, adminStartSuguruCellTest } from '@/app/actions/conecfSuguru';

type SalonOption = { id: number; name: string };
const KEYS: Array<[string, string]> = [['shop_boost', '集客ブースト'], ['cast_appeal', 'セラピストアピール'], ['job_appeal', '求人ワンクリックアピール'], ['job_now', '本日体験入店']];
// ★ 第1811便: 投稿（conecf_esutama_posts）
// ★ 第1831便: 全国エステランキング（conecf_zenkoku_options）。ON にした店はコネックエフの「全国エステランキング設定」に出る
const ZENKOKU_KEYS: Array<[string, string]> = [['news', '全国エステランキング：ニュース投稿'], ['recommend', '全国エステランキング：おすすめセラピスト']];
const POST_KEYS: Array<[string, string]> = [['guest_realtime', 'リアルタイム集客（投稿）'], ['job_realtime', 'リアルタイム求人（投稿）'], ['mailmag', 'メールマガジン（配信）'], ['job_blog', '店長の求人ブログ（投稿）']];

export default function EsutamaOptionsAdmin({ allSalons, onToast }: { allSalons: SalonOption[]; onToast: (msg: string) => void }) {
  const [salonId, setSalonId] = useState<number>(0);
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [postEnabled, setPostEnabled] = useState<Record<string, boolean>>({});
  const [zkEnabled, setZkEnabled] = useState<Record<string, boolean>>({});
  const [movieEnabled, setMovieEnabled] = useState(false);
  const [magEnabled, setMagEnabled] = useState(false);
  const [rankImgEnabled, setRankImgEnabled] = useState(false);
  const [vanillaEnabled, setVanillaEnabled] = useState(false);
  const [job109Enabled, setJob109Enabled] = useState(false);
  const [suguruEnabled, setSuguruEnabled] = useState(false);
  const [suguruAsk, setSuguruAsk] = useState(false);
  const [noteEnabled, setNoteEnabled] = useState(false);
  const [noteReady, setNoteReady] = useState(true);

  useEffect(() => {
    if (!salonId) { setEnabled({}); return; }
    let alive = true;
    adminGetEsutamaOptions(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) { setEnabled(r.data.enabled); setReady(r.data.ready); } else onToast(r.error);
    });
    adminGetEsutamaPosts(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) setPostEnabled(r.data.enabled); else onToast(r.error);
    });
    adminGetZenkokuOptions(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) setZkEnabled(r.data.enabled); else onToast(r.error);
    });
    adminGetEkichikaMovies(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) setMovieEnabled(r.data.enabled); else onToast(r.error);
    });
    adminGetEkichikaMagazines(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) setMagEnabled(r.data.enabled); else onToast(r.error);
    });
    adminGetEkichikaRankImages(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) setRankImgEnabled(r.data.enabled); else onToast(r.error);
    });
    // ★ 第2073便: はじめての風俗アルバイトの上位表示（conecf_job109_bump）
    adminGetJob109Bump(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) setJob109Enabled(r.data.enabled); else onToast(r.error);
    });
    // ★ 第2173便: 公式HP（すぐるくん）を ID・パスワード登録に出すか（conecf_suguru）
    adminGetSuguru(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) setSuguruEnabled(r.data.enabled); else onToast(r.error);
    });
    // ★ 第1903便: バニラ店長ブログ（conecf_vanilla_blog）
    adminGetVanillaBlog(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) setVanillaEnabled(r.data.enabled); else onToast(r.error);
    });
    // ★ 第1941便: エステ魂の写メNote（conecf_esutama_notes）
    adminGetEsutamaNote(salonId).then((r) => {
      if (!alive) return;
      if (r.ok) { setNoteEnabled(r.data.enabled); setNoteReady(r.data.ready); } else onToast(r.error);
    });
    return () => { alive = false; };
  }, [salonId, onToast]);

  const toggle = async (key: string, on: boolean) => {
    setBusy(true);
    const r = await adminSetEsutamaOption({ salonId, key, enabled: on });
    setBusy(false);
    if (!r.ok) { onToast(r.error); return; }
    setEnabled((e) => ({ ...e, [key]: on }));
    onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）');
  };

  const togglePost = async (key: string, on: boolean) => {
    setBusy(true);
    const r = await adminSetEsutamaPost({ salonId, key, enabled: on });
    setBusy(false);
    if (!r.ok) { onToast(r.error); return; }
    setPostEnabled((e) => ({ ...e, [key]: on }));
    onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）');
  };

  const toggleZk = async (key: string, on: boolean) => {
    setBusy(true);
    const r = await adminSetZenkokuOption({ salonId, key, enabled: on });
    setBusy(false);
    if (!r.ok) { onToast(r.error); return; }
    setZkEnabled((e) => ({ ...e, [key]: on }));
    onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）');
  };

  return (
    <div className="space-y-3 text-sm">
      <p className="text-[12px] text-gray-500">ON にした店だけ、コネックエフの左メニューに「エステ魂オプション」が出ます。押すのはエステ魂で有料オプションを契約している店だけにしてください。</p>
      <select className="w-full max-w-sm border border-gray-300 rounded-lg px-2 py-1.5 bg-white" value={salonId} onChange={(e) => setSalonId(Number(e.target.value))}>
        <option value={0}>店舗を選ぶ…</option>
        {allSalons.map((s) => <option key={s.id} value={s.id}>{s.id}：{s.name}</option>)}
      </select>
      {salonId > 0 && (
        <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg bg-white">
          {KEYS.map(([k, l]) => (
            <label key={k} className="flex items-center gap-3 px-3 py-2">
              <input type="checkbox" disabled={busy} checked={enabled[k] === true} onChange={(e) => toggle(k, e.target.checked)} />
              <span className="font-bold">{l}</span>
              {ready[k] === false && <span className="text-[11px] text-amber-600">準備中（押す仕組みはまだ。ON にしても押しません）</span>}
            </label>
          ))}
          <label className="flex items-center gap-3 px-3 py-2">
            <input type="checkbox" disabled={busy} checked={movieEnabled} onChange={async (e) => { const on = e.target.checked; setBusy(true); const r = await adminSetEkichikaMovies({ salonId, enabled: on }); setBusy(false); if (!r.ok) { onToast(r.error); return; } setMovieEnabled(on); onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）'); }} />
            <span className="font-bold">駅ちか：動画投稿</span>
          </label>
          <label className="flex items-center gap-3 px-3 py-2">
            <input type="checkbox" disabled={busy} checked={magEnabled} onChange={async (e) => { const on = e.target.checked; setBusy(true); const r = await adminSetEkichikaMagazines({ salonId, enabled: on }); setBusy(false); if (!r.ok) { onToast(r.error); return; } setMagEnabled(on); onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）'); }} />
            <span className="font-bold">駅ちか：プラチナムマガジン</span>
          </label>
          <label className="flex items-center gap-3 px-3 py-2">
            <input type="checkbox" disabled={busy} checked={rankImgEnabled} onChange={async (e) => { const on = e.target.checked; setBusy(true); const r = await adminSetEkichikaRankImages({ salonId, enabled: on }); setBusy(false); if (!r.ok) { onToast(r.error); return; } setRankImgEnabled(on); onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）'); }} />
            <span className="font-bold">駅ちか：店舗メイン／ランキング</span>
          </label>
          {ZENKOKU_KEYS.map(([k, l]) => (
            <label key={k} className="flex items-center gap-3 px-3 py-2">
              <input type="checkbox" disabled={busy} checked={zkEnabled[k] === true} onChange={(e) => toggleZk(k, e.target.checked)} />
              <span className="font-bold">{l}</span>
            </label>
          ))}
          <label className="flex items-center gap-3 px-3 py-2">
            <input type="checkbox" disabled={busy} checked={vanillaEnabled} onChange={async (e) => { const on = e.target.checked; setBusy(true); const r = await adminSetVanillaBlog({ salonId, enabled: on }); setBusy(false); if (!r.ok) { onToast(r.error); return; } setVanillaEnabled(on); onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）'); }} />
            <span className="font-bold">バニラ：店長ブログ</span>
          </label>
          <label className="flex items-center gap-3 px-3 py-2">
            <input type="checkbox" disabled={busy} checked={job109Enabled} onChange={async (e) => { const on = e.target.checked; setBusy(true); const r = await adminSetJob109Bump({ salonId, enabled: on }); setBusy(false); if (!r.ok) { onToast(r.error); return; } setJob109Enabled(on); onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）'); }} />
            <span className="font-bold">はじめての風俗アルバイト：上位表示</span>
          </label>
          <label className="flex items-center gap-3 px-3 py-2">
            <input type="checkbox" disabled={busy} checked={suguruEnabled} onChange={async (e) => { const on = e.target.checked; setBusy(true); const r = await adminSetSuguru({ salonId, enabled: on }); setBusy(false); if (!r.ok) { onToast(r.error); return; } setSuguruEnabled(on); onToast(on ? 'ON にしました（ID・パスワード登録に出ます）' : 'OFF にしました（ID・パスワード登録から消えます）'); }} />
            <span className="font-bold">公式HP（すぐるくん）：ID・パスワード登録に出す</span>
          </label>
          {/* ★ 第2177便: 保存の試し（1マス送って戻す）。運営だけ・開店前に */}
          {suguruEnabled && (
            <div className="px-3 py-2 text-[13px] leading-relaxed text-slate-600">
              {!suguruAsk ? (
                <button type="button" disabled={busy} onClick={() => setSuguruAsk(true)} className="border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">公式HP（すぐるくん）：保存の試し（1マス送って戻す）</button>
              ) : (
                <div className="border border-amber-300 bg-amber-50 p-3">
                  <p>いちばん先の日の空のマスを1つ選び、12:00〜18:00 の出勤を入れて、すぐ「出勤なし」に戻します。<b>公式サイトにその出勤が1〜2分出ます。開店前に押してください。</b>結果は、その店のコネックエフの「更新結果」に出ます（数分かかります）。5分たっても「成功です」か「元どおり」の行が出ないときは、公式HPの管理画面で、いちばん先の日に 12:00〜18:00 が残っていないか見てください。</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" disabled={busy} onClick={async () => { setBusy(true); const r = await adminStartSuguruCellTest({ salonId }); setBusy(false); setSuguruAsk(false); onToast(r.ok ? '保存の試しを受け付けました。数分後に「更新結果」でご確認ください' : r.error); }} className="bg-amber-600 px-3 py-1.5 font-bold text-white hover:bg-amber-700 disabled:opacity-40">試しを実行する</button>
                    <button type="button" disabled={busy} onClick={() => setSuguruAsk(false)} className="border border-slate-300 bg-white px-3 py-1.5 font-bold text-slate-600">やめる</button>
                  </div>
                </div>
              )}
            </div>
          )}
          <label className="flex items-center gap-3 px-3 py-2">
            <input type="checkbox" disabled={busy || !noteReady} checked={noteEnabled} onChange={async (e) => { const on = e.target.checked; setBusy(true); const r = await adminSetEsutamaNote({ salonId, enabled: on }); setBusy(false); if (!r.ok) { onToast(r.error); return; } setNoteEnabled(on); onToast(on ? 'ON にしました' : 'OFF にしました（その店の自動も止めました）'); }} />
            <span className="font-bold">エステ魂：写メNote</span>
            {!noteReady && <span className="text-[11px] text-amber-600">追加SQL_第1941便 を流すと使えます</span>}
          </label>
          {POST_KEYS.map(([k, l]) => (
            <label key={k} className="flex items-center gap-3 px-3 py-2">
              <input type="checkbox" disabled={busy} checked={postEnabled[k] === true} onChange={(e) => togglePost(k, e.target.checked)} />
              <span className="font-bold">{l}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
