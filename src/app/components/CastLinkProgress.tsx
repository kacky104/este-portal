'use client';

import { CardLink } from '@/components/CardLink';
import { useEffect, useState } from 'react';
import { getSalonCastLinkRoster } from '@/app/actions/castInvite';
// ★ 第893便: 「招待する」の左横に「QR」（リンク・QRで招待の小窓）
import { CastInviteLinkButton } from './CastInviteLinkButton';

// ★ 第884便（カッキーさん）: 「セラピストページ連携」の連携率と、まだ連携していない方の一覧。
// ★ 第885便: コネックエフのホームとフクエスのマイページ（今すぐの画面）で同じ部品を使う（tone で色だけ変える）。
// ★ ねらい: オーナー様が数字を見て、未連携の方を招待したくなるように。
// ★ 数えるのは【公開中】のセラピストだけ（★ 非公開＝お休み・退店予定の方で率を下げない）。
// ★ 第1093便・第1095便（カッキーさん）: 連携したセラピストは、セラピストランキングに毎週 +5 ポイント（枠で目立たせず、説明文の中に書く）。
// ★ 第1183便（カッキーさん）: お店の「おすすめランキング」にも、連携率の半分のポイントが毎週つくことを説明文に足した。
//   ★ ランキングの名前は画面のタブと同じ「おすすめランキング」。★ 点は連携率そのままではなく【÷2】（第948便の SQL が正本）。
// ★ 招待そのものは各セラピストの編集ページで行う（★ ここは入口だけ。招待の処理を2つ持たない）。
// ★ 第1776便（カッキーさん・11/8）: showLinked のとき、未連携の一覧の下に「連携済みの方」の一覧も出す（コネックエフのホーム）。

const SHOW = 8;

type Row = { id: string; name: string; imageUrl: string | null; isActive: boolean; status: 'linked' | 'invited' | 'none' };

const TONES = {
  indigo: {
    card: 'bg-white border border-slate-200 shadow-[0_1px_2px_rgba(31,35,51,0.05)] p-5 space-y-3',
    num: 'text-indigo-700',
    bar: 'bg-gradient-to-r from-indigo-500 to-indigo-700',
    btn: 'border-indigo-300 text-indigo-700 hover:bg-indigo-50',
  },
  pink: {
    card: 'bg-white rounded-none border border-slate-100 shadow-sm p-5 space-y-3',
    num: 'text-pink-600',
    bar: 'bg-gradient-to-r from-pink-500 to-orange-400',
    btn: 'border-pink-300 text-pink-600 hover:bg-pink-50',
  },
} as const;

export function CastLinkProgress({ salonId, editHref, tone = 'indigo', onToast, guideHref, aboutHref, showLinked = false, viewHref }: {
  salonId: number | null;
  /** 「招待する／確認する」の行き先（そのセラピストの編集ページ） */
  editHref: (therapistId: string) => string;
  tone?: keyof typeof TONES;
  /** ★ 第1169便（カッキーさん）: 見出しの横に出す「作り方」の行き先（マイページ＝/mypage/cast-guide・第1170便からコネックエフのホーム＝/cast-guide）。無ければ出さない */
  guideHref?: string;
  /** ★ 第1666便（カッキーさん）: 「作り方」の左に出す「セラピストページとは」の行き先（マイページ＝/mypage/cast-about）。無ければ出さない */
  aboutHref?: string;
  onToast?: (m: string) => void;
  /** ★ 第1776便: 未連携の一覧の下に「連携済みの方」の一覧も出す */
  showLinked?: boolean;
  /** ★ 第1777便: 連携済みの方の「ページを見る」（オーナー様が見るだけで開く）の行き先。無ければ出さない */
  viewHref?: (therapistId: string) => string;
}) {
  const T = TONES[tone];
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [showAllLinked, setShowAllLinked] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (salonId == null) return;
    let alive = true;
    void getSalonCastLinkRoster({ salonId }).then((r) => {
      if (!alive) return;
      if (!r.ok) { setError(true); return; }
      setRows(r.rows);
    }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [salonId, reload]);

  // ★ 読めなかったときは出さない（★ 0% と書かない。読めていないことと0名は違う）
  if (salonId == null || error || !rows) return null;
  const active = rows.filter((g) => g.isActive);
  if (active.length === 0) return null;

  const done = active.filter((g) => g.status === 'linked');
  // ★ 招待中の方を後ろに（★ まだ何もしていない方から招待してもらう）
  const rest = active
    .filter((g) => g.status !== 'linked')
    .sort((a, b) => Number(a.status === 'invited') - Number(b.status === 'invited'));
  const pct = Math.round((done.length / active.length) * 100);
  const shown = showAll ? rest : rest.slice(0, SHOW);
  const shownLinked = showAllLinked ? done : done.slice(0, SHOW);

  return (
    <div className={T.card}>
      <div className="flex items-end justify-between gap-3 flex-wrap">
        {/* ★ 第1667便: スマホで見出しとリンクが折れて崩れたので、折り返すときは行ごと下へ（文字の途中では折らない） */}
        <div className="flex items-baseline gap-x-3 gap-y-1 flex-wrap">
          <h3 className="text-[16px] font-bold text-slate-700 whitespace-nowrap">セラピストページ連携</h3>
          {aboutHref && (
            <CardLink href={aboutHref} target="_blank" rel="noopener noreferrer" className={`text-[13px] font-bold underline underline-offset-2 hover:opacity-80 whitespace-nowrap ${T.num}`}>
              セラピストページとは
            </CardLink>
          )}
          {guideHref && (
            <CardLink href={guideHref} target="_blank" rel="noopener noreferrer" className={`text-[13px] font-bold underline underline-offset-2 hover:opacity-80 whitespace-nowrap ${T.num}`}>
              作り方
            </CardLink>
          )}
        </div>
        <p className="text-[14px] text-slate-500 tabular-nums">
          <b className={`text-[22px] font-black ${T.num}`}>{done.length}</b>
          <span className="mx-1">/</span>{active.length}名 連携済み（{pct}%）
        </p>
      </div>
      <div className="h-2.5 bg-slate-100 overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full ${T.bar} transition-all`} style={{ width: `${pct}%` }} />
      </div>
      {/* ★ 第1503便（カッキーさん・2026-10-15）: ランキングの加点の説明（セラピスト+5・お店は連携率の半分）と「公開中の方だけ数えています」は消した。
          ★ 加点そのものは変えていない（src/lib/rankingPoints.ts）。説明は作り方ページのほうに残っている */}
      <p className="text-[13px] text-slate-500 leading-relaxed">
        連携したセラピストは、写メ日記や今すぐなど、自分のスマホから更新できます。
      </p>

      {rest.length === 0 ? (
        <p className="text-[14px] font-bold text-emerald-700">公開中のセラピスト全員が連携済みです。</p>
      ) : (
        <div>
          <p className="text-[13.5px] font-bold text-slate-600 mb-2">まだ連携していない方（{rest.length}名）</p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {shown.map((g) => {
              const inv = g.status === 'invited';
              return (
                <li key={g.id} className="flex items-center gap-2.5 border border-slate-200 px-2.5 py-2">
                  <span className="w-9 h-9 flex-none rounded-full overflow-hidden bg-slate-100">
                    {g.imageUrl
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={g.imageUrl} alt="" className="w-full h-full object-cover" />
                      : null}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] text-slate-700">{g.name || '（名前なし）'}</span>
                    <span className={`block text-[12px] ${inv ? 'text-amber-600' : 'text-rose-500'}`}>
                      {inv ? '招待中（本人のログイン待ち）' : '未連携'}
                    </span>
                  </span>
                  <CastInviteLinkButton
                    variant="compact"
                    therapistId={g.id}
                    therapistName={g.name}
                    salonId={salonId}
                    tone={tone}
                    onToast={onToast ?? (() => {})}
                    onClosed={() => setReload((n) => n + 1)}
                    triggerClassName={`flex-none h-8 px-3 inline-flex items-center border bg-white text-[12.5px] font-bold ${T.btn}`}
                  />
                  <CardLink href={editHref(g.id)}
                    className={`flex-none h-8 px-3 inline-flex items-center border text-[12.5px] font-bold ${T.btn}`}>
                    {inv ? '確認する' : '招待する'}
                  </CardLink>
                </li>
              );
            })}
          </ul>
          {rest.length > shown.length && (
            <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-[14px] font-bold text-slate-500 underline">
              残り{rest.length - shown.length}名を見る
            </button>
          )}
        </div>
      )}

      {/* ★ 第1776便（カッキーさん）: 連携済みの方。押すとそのセラピストの編集ページ（連携の状態を確かめられる） */}
      {showLinked && done.length > 0 && (
        <div className="pt-1">
          <p className="text-[13.5px] font-bold text-slate-600 mb-2">連携済みの方（{done.length}名）</p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {shownLinked.map((g) => (
              <li key={g.id} className="flex items-center gap-2.5 border border-slate-200 px-2.5 py-2">
                <span className="w-9 h-9 flex-none rounded-full overflow-hidden bg-slate-100">
                  {g.imageUrl
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={g.imageUrl} alt="" className="w-full h-full object-cover" />
                    : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] text-slate-700">{g.name || '（名前なし）'}</span>
                  <span className="block text-[12px] text-emerald-600">連携済み</span>
                </span>
                {viewHref && (
                  <a href={viewHref(g.id)} target="_blank" rel="noopener noreferrer"
                    className={`flex-none h-8 px-3 inline-flex items-center border bg-white text-[12.5px] font-bold ${T.btn}`}>
                    ページを見る
                  </a>
                )}
                <CardLink href={editHref(g.id)}
                  className={`flex-none h-8 px-3 inline-flex items-center border text-[12.5px] font-bold ${T.btn}`}>
                  確認する
                </CardLink>
              </li>
            ))}
          </ul>
          {done.length > shownLinked.length && (
            <button type="button" onClick={() => setShowAllLinked(true)} className="mt-2 text-[14px] font-bold text-slate-500 underline">
              残り{done.length - shownLinked.length}名を見る
            </button>
          )}
        </div>
      )}
    </div>
  );
}
