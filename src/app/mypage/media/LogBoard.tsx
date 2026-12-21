'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { MEDIA_SITES } from '@/lib/mediaSites';
import { useMediaBrand } from './mediaBrand';
import { useConecfSession } from '@/app/conecf/ConecfSession';
import { providerLabel } from '@/lib/mediaAudit';
import { getSlotMirrorProgress, type SlotMirrorProgress } from '@/app/actions/slotMirrorProgress';
import {
  sortLogRows,
  filterLogRows,
  hasLogFilter,
  logTally,
  logEmptyReason,
  logEmptyMessage,
  siteOnlyFilter,
  logScope,
  logCountLabel,
  outcomeTone,
  outcomeLabel,
  nextLogLimit,
  visibleLogRows,
  hiddenLogCount,
  detailToggleLabel,
  detailToggleNote,
  LOG_LIMIT_STEPS,
  EMPTY_LOG_FILTER,
  type MediaLogRow,
  type LogFilter,
} from '@/lib/mediaLogView';
import { getMediaAuditRows } from '@/app/actions/mediaCredentials';

// 連携の記録（第64便・㉞ その6）。
//
// ★★ 4サイトになったので「どこへ」が要る。全部入りの履歴には媒体の列が無かった
//   （駅ちかしか無かったので要らなかった）。
//
// ★★★ 並べ替えない。失敗を上に上げない（設計メモ §201）。
//   記録は起きた順に読むもの。並べ替えると「ログインできなかった → だから送れなかった」
//   という順番が消える。★ 代わりに失敗の件数を上に出し、失敗だけに絞れるようにする。
//
// ★ 判定は src/lib/mediaLogView.ts（純粋関数）。ここは値を集めて並べるだけ。

const CARD = 'bg-white border border-slate-200 shadow-[0_1px_2px_rgba(31,35,51,0.05)]';

const fmt = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ja-JP', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
};

const TONE_DOT: Record<string, string> = {
  ok: 'bg-emerald-500',
  bad: 'bg-rose-500',
  warn: 'bg-amber-500',
  unknown: 'bg-slate-300',
};
const TONE_TEXT: Record<string, string> = {
  ok: 'text-emerald-700',
  bad: 'text-rose-600',
  warn: 'text-amber-700',
  unknown: 'text-slate-400',
};

function Pills({
  label, value, options, onChange,
}: {
  label: string;
  value: string;
  options: Array<{ v: string; t: string }>;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      {/* ★ 第768便: 「サイト」が2行に折れていた（w-9）。★ 1行で収まる幅に */}
      <span className="text-[13px] font-bold text-slate-400 w-11 flex-none whitespace-nowrap">{label}</span>
      <div className="flex gap-1.5 flex-wrap">
        {options.map((o) => (
          <button
            key={o.v}
            type="button"
            onClick={() => onChange(o.v)}
            aria-pressed={value === o.v}
            className={`rounded-full px-3 py-1 border text-[13px] font-bold transition-colors ${
              value === o.v
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white text-slate-500 border-slate-200 hover:border-indigo-300 hover:text-indigo-700'
            }`}
          >
            {o.t}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LogBoard({ salonId }: { salonId: number | null }) {
  const brand = useMediaBrand();
  // ★ 第2175便: 運営が ON にした店だけに出すサイト（公式HP すぐるくん）は、ON の店でだけ絞り込みに出す（コネックエフの外では出ない）
  const { state: shellState } = useConecfSession();
  const [rows, setRows] = useState<MediaLogRow[]>([]);
  /** ★ 読めたか。★ false のあいだ「記録がありません」と書かない */
  const [known, setKnown] = useState(false);
  /** ★★ この先にまだ記録があるか。★ 行数からは見分けられない（たたむ行が窓を食う） */
  const [more, setMore] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [limit, setLimit] = useState<number>(LOG_LIMIT_STEPS[0]);
  const [filter, setFilter] = useState<LogFilter>(EMPTY_LOG_FILTER);
  /**
   * ★★★ 途中の細かい記録を開くか（第149便）。★ 既定は【たたむ】。
   *   ★ 「確かめる」を1回押しただけで人ごとの読み取りが46行並び、
   *     押したご本人が「何か動き続けている」と不安になった（2026-09-04 23:00）。
   *   ★★ 消したのではない。★ 出す・出さないの物差しは src/lib/mediaAudit.ts の1本だけ。
   */
  const [showDetail, setShowDetail] = useState(false);
  /** ★ 第1684便: 駅ちかの枠2以降を「枠1と同じ」にする自動登録の進み具合（コネックエフだけ・そろっていない枠だけ） */
  const [mirror, setMirror] = useState<SlotMirrorProgress[]>([]);

  const load = useCallback(async () => {
    if (salonId == null) return;
    if (brand.isConecf) {
      getSlotMirrorProgress({ salonId }).then((m) => { if (m.ok) setMirror(m.items); }).catch(() => { /* 出さないだけ */ });
    }
    const res = await getMediaAuditRows({ salonId, limit, ...(filter.provider ? { provider: filter.provider } : {}) });
    if (res.ok) {
      setRows(res.data.rows as MediaLogRow[]);
      // ★ 「この先にまだあるか」はサーバーが見分けている（getMediaAuditRows）。★ 行数から推さない
      setMore(res.data.more);
      setKnown(true);
      setLoadError('');
    } else {
      setKnown(false);
      setMore(false);
      setLoadError(res.error);
    }
  }, [salonId, limit, brand.isConecf, filter.provider]);

  useEffect(() => { void load(); }, [load]);

  const sorted = useMemo(() => sortLogRows(rows), [rows]);
  // ★★★ たたむ行を外したもの（第149便）。★ 数も一覧も、この同じ並びから作る。
  //   ★ 数と一覧で別の並びを使うと、「6件」と書いてあるのに5行しか出ない、が起きる。
  const listed = useMemo(() => visibleLogRows(sorted, showDetail), [sorted, showDetail]);
  const shown = useMemo(() => filterLogRows(listed, filter), [listed, filter]);
  // ★★ 上の数はサイトだけで絞る（§205）。結果の絞り込みは一覧にだけ効かせる。
  //   ★ そうしないと「うまくいかなかったもの」を選んだとき、2つの数が同じ値になる。
  const forTally = useMemo(() => filterLogRows(listed, siteOnlyFilter(filter)), [listed, filter]);
  const tally = logTally({ known, rows: forTally });

  // ★ たたんである件数。★ 絞り込みの前の数（開けば何件出るかを正しく言う）
  const hidden = useMemo(() => hiddenLogCount(sorted), [sorted]);
  // ★ 「もっと見る」の判定は【店舗様に出す行】の数で見る。
  //   ★ サーバーは出す行が limit 件そろうところまでを返している（getMediaAuditRows）
  const shownCount = useMemo(() => visibleLogRows(sorted, false).length, [sorted]);

  // ★★ 数えた範囲。★ 読めた件数が上限ちょうどなら「直近◯件」と断る（第66便・§210）
  const scope = logScope({ known, loaded: shownCount, limit, more });

  const reason = logEmptyReason({ known, filter, totalBeforeFilter: listed.length });
  const filteredSiteName = filter.provider === '' ? '' : providerLabel(filter.provider);
  const nextLimit = nextLogLimit(limit);

  return (
    <div className="space-y-3">
      {/* ── この画面は何か ── */}
      {/* ★ 第211便（2026-09-07・カッキーさん）: 76字 → 1文。★ 第1875便: カードをやめて1行に */}
      <p className="px-1 text-[13.5px] text-slate-500 leading-relaxed">
        {/* ★ 第718便: フクエスリンクは駅ちかだけ（カッキーさん） */}
        {brand.isConecf ? `${brand.name}が各サイトへ行ったことの記録です` : 'フクエスが駅ちかで行ったことの記録です'}（書き換えできません）。
      </p>

      {/* ── ★ 第1684便: 枠1と同じにする登録の進み具合（20分に1人・第1681便 → 第1689便で出勤が先） ── */}
      {mirror.map((m) => {
        // ★ 第1870便: 自動では試さなくなった方（held）は「残り」に数えない。残りがその方たちだけなら「止まっています」
        const held = m.held ?? [];
        const left = Math.max(0, m.total - m.done - held.length);
        const stopped = left === 0 && held.length > 0;
        const pct = m.total > 0 ? Math.round((m.done / m.total) * 100) : 0;
        return (
          <div key={`${m.provider}#${m.slot}`} className={`${CARD} p-4`}>
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-[14.5px] font-black text-slate-800">{m.label} {stopped ? 'への自動登録は、ここで止まっています' : 'にセラピストを登録しています'}</span>
              <span className="text-[16px] font-black text-indigo-700 tabular-nums">{m.done} ／ {m.total} 名</span>
              {/* ★ 第1700便（B-4）: 出勤の送信と交互なので、残り時間は「目安」。長いときは時間で */}
              {!stopped && <span className="text-[13px] text-slate-500">（20分に1人・残りの目安 約{left * 20 >= 60 ? `${Math.floor((left * 20) / 60)}時間${(left * 20) % 60 ? `${(left * 20) % 60}分` : ''}` : `${left * 20}分`}）</span>}
            </div>
            <div className="mt-2 h-2 w-full rounded-full bg-slate-100 overflow-hidden">
              <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1.5 text-[13px] text-slate-500 leading-relaxed">枠1と同じ顔ぶれになるよう、順に自動で登録しています。登録できた方から出勤・写真・即ヒメも届きます。</p>
            {held.length > 0 && (
              <div className="mt-2 border border-amber-300 bg-amber-50 px-3 py-2 space-y-1">
                <p className="text-[13.5px] font-bold text-amber-800">自動で登録できなかった方（{held.length}名）</p>
                <ul className="text-[13px] text-slate-700 leading-relaxed list-disc pl-5">
                  {held.map((h) => <li key={h.therapistId}><b className="font-bold">{h.name}</b> さん … {h.reason}</li>)}
                </ul>
                <p className="text-[12.5px] text-slate-500 leading-relaxed">
                  <a href={brand.link('roster')} className="font-bold text-indigo-600 underline underline-offset-4">セラピスト登録状況一覧</a>
                  の「△」から連携・登録してください。内容を直して保存すると、自動でもまた試します。
                </p>
              </div>
            )}
          </div>
        );
      })}

      {/* ── 数 ── */}
      <div className={`${CARD} grid grid-cols-2`}>
        <div className="px-4 py-3 border-r border-slate-200">
          <div className="text-[12.5px] font-bold text-slate-400">
            {logCountLabel({
              scope,
              siteName: filter.provider === '' ? '' : providerLabel(filter.provider),
              limit,
            })}
          </div>
          <div className="text-[21px] font-black tabular-nums text-slate-800">
            {/* ★★ 読めていなければ 0 ではなく「—」 */}
            {tally === null ? '—' : tally.total}
            {tally !== null && <span className="text-[13.5px] font-bold text-slate-400 ml-0.5">件</span>}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[12.5px] font-bold text-slate-400">うまくいかなかったもの</div>
          <div className={`text-[21px] font-black tabular-nums ${tally && tally.failed > 0 ? 'text-rose-600' : 'text-slate-800'}`}>
            {tally === null ? '—' : tally.failed}
            {tally !== null && <span className="text-[13.5px] font-bold text-slate-400 ml-0.5">件</span>}
          </div>
        </div>
      </div>

      {/* ★★ 窓のときだけ、数えた範囲を書く。★ 全部読めているときは何も書かない */}
      {/* ★ 第211便（カッキーさん）: 断り書き「いまは直近50件だけを数えています…」は外した。
          ★ 見出し「記録（直近50件）」（logCountLabel）が同じことを言っている。二度言わない */}

      {/* ── 絞り込み ── */}
      <div className={`${CARD} p-3.5 space-y-2.5`}>
        {/* ★ 第718便: フクエスリンクは駅ちかだけなので、サイトの絞り込みは出さない（コネックエフだけ） */}
        {brand.isConecf && (
        <Pills
          label="サイト"
          value={filter.provider}
          onChange={(v) => setFilter((f) => ({ ...f, provider: v }))}
          options={[
            { v: '', t: 'すべて' },
            // ★★ 記録が1件も無いサイトも選べるようにする。
            //   ★ 選べないと「まだ動いていない」ことを確かめられない
            // ★ 第768便（カッキーさん）: エステラブは外す（写メ日記の転送だけで、更新結果に記録が出ないため）
            ...MEDIA_SITES.filter((s) => s.provider !== 'esulove' && (!s.adminGated || (s.provider === 'suguru' && shellState?.suguruNav === true))).map((s) => ({ v: s.provider, t: s.name })),
          ]}
        />
        )}
        <Pills
          label="結果"
          value={filter.outcome}
          onChange={(v) => setFilter((f) => ({ ...f, outcome: v }))}
          options={[
            { v: '', t: 'すべて' },
            { v: 'ok', t: 'できたもの' },
            { v: 'failed', t: 'うまくいかなかったもの' },
          ]}
        />
        {hasLogFilter(filter) && (
          <button
            type="button"
            onClick={() => setFilter(EMPTY_LOG_FILTER)}
            className="text-[13.5px] font-bold text-indigo-700 hover:underline"
          >
            絞り込みを外す
          </button>
        )}
      </div>

      {loadError && (
        <p className="text-[14px] text-rose-600 leading-relaxed px-1">
          記録を読み込めませんでした：{loadError}
          <br />
          件数は「—」にしています。
        </p>
      )}

      {/* ── 記録 ── */}
      <div className={`${CARD} p-4`}>
        {shown.length === 0 ? (
          <p className="text-[14px] text-slate-400 leading-relaxed">
            {logEmptyMessage(reason, filteredSiteName)}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {shown.map((r) => {
              const tone = outcomeTone(r.outcome, r.noChange);
              return (
                <li key={r.id} className="py-3 first:pt-0 last:pb-0 flex items-start gap-2.5">
                  <span
                    className={`mt-1.5 w-2 h-2 rounded-full flex-none ${TONE_DOT[tone]}`}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] text-slate-400 tabular-nums">{fmt(r.createdAt)}</span>
                      {/* ★★ 4サイトになったので、どこへの記録かを毎行に出す */}
                      <span className="rounded text-[12px] font-bold px-1.5 py-px bg-slate-100 text-slate-600">
                        {providerLabel(r.provider)}（枠{r.slot}）
                      </span>
                      <span className={`text-[13px] font-bold ${TONE_TEXT[tone]}`}>
                        {outcomeLabel(r.outcome, r.event, r.noChange)}
                      </span>
                    </div>
                    <p className="text-[14px] text-slate-600 leading-relaxed mt-0.5">{r.summary}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ── ★★★ くわしい記録（第149便）── */}
      {/* ★ たたむ行が1件も無ければ、ボタンごと出さない（押せないボタンを置かない） */}
      {known && hidden > 0 && (
        <div className={`${CARD} p-3.5`}>
          <button
            type="button"
            onClick={() => setShowDetail((v) => !v)}
            aria-expanded={showDetail}
            className="text-[14px] font-bold text-indigo-700 hover:underline"
          >
            {detailToggleLabel(hidden, showDetail)}
          </button>
          <p className="text-[13.5px] text-slate-400 leading-relaxed mt-1">
            {brand.text(detailToggleNote(hidden))}
          </p>
        </div>
      )}

      {/* ── もっと見る ── */}
      {known && more && (
        <div className="text-center">
          {nextLimit === null ? (
            <p className="text-[13.5px] text-slate-400">
              直近{limit}件まで表示しています。
            </p>
          ) : (
            <button
              type="button"
              onClick={() => setLimit(nextLimit)}
              className="px-4 py-2 border border-slate-300 bg-white text-[14px] font-bold text-slate-600 hover:bg-slate-50"
            >
              もっと見る（{nextLimit}件まで）
            </button>
          )}
        </div>
      )}
    </div>
  );
}
