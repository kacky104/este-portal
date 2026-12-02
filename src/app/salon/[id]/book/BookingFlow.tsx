'use client';

import { useState } from 'react';
import {
  getTherapistScheduleDays,
  getSlots,
  createBooking,
  type BookableTherapist,
  type ScheduleDay,
} from '@/app/actions/booking';
// ★ 第1114便: 型は boardData.ts から（'use server' のファイルからは型を再エクスポートできないため）
import type { BookingCourse } from '@/app/lib/booking/boardData';
import type { Slot } from '@/app/lib/booking/slots';
import { getBusinessDateJST } from '@/lib/dutyStatus';
import { CALLBACK_PREF_OPTIONS, callbackPrefLabel } from '@/app/lib/booking/callbackPref';
import { normalizePhone } from '@/app/lib/validation/phone';
import { BOOKING_NAME_MAX, BOOKING_NOTE_MAX } from '@/app/lib/booking/limits';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

// "YYYY-MM-DD" → "M/D(曜)"。日付文字列を直接分解し曜日は UTC 正午基準で算出（ブラウザTZ非依存）。
function formatDateTab(dateStr: string, isToday: boolean): { md: string; wd: string; today: boolean } {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wdIndex = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return {
    md: `${m}/${d}`,
    wd: WEEKDAYS[wdIndex],
    today: isToday,
  };
}

// slotのラベル "HH:MM" から "時"（先頭2桁）を取り出す。
function hourOf(label: string): string {
  return label.slice(0, 2);
}

type Step = 'therapist' | 'course' | 'date' | 'time' | 'info' | 'confirm' | 'done';

export function BookingFlow({
  salonId,
  salonName,
  phone,
  courses,
  therapists,
}: {
  salonId: number;
  salonName: string;
  phone: string | null;
  courses: BookingCourse[];
  therapists: BookableTherapist[];
}) {
  const [step, setStep] = useState<Step>('therapist');
  // ★ 第1725便（カッキーさん）: セラピストは最初 6 人だけ。「一覧を見る」で全員に広げる
  const THERAPIST_PREVIEW = 6;
  const [showAllTherapists, setShowAllTherapists] = useState(false);
  // 「今日」ラベルは営業日基準の当日と一致する日付にのみ付ける（出勤の無い当日でも誤表示しない）。
  const businessToday = getBusinessDateJST(0);

  const [therapist, setTherapist] = useState<BookableTherapist | null>(null);
  const [course, setCourse] = useState<BookingCourse | null>(null);
  const [days, setDays] = useState<ScheduleDay[]>([]);
  const [daysLoading, setDaysLoading] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);

  const [customerName, setCustomerName] = useState('');
  const [customerTel, setCustomerTel] = useState('');
  const [callbackPref, setCallbackPref] = useState('none');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // ── ステップ遷移ハンドラ ──
  const chooseTherapist = async (t: BookableTherapist) => {
    setTherapist(t);
    setCourse(null);
    setSelectedDate(null);
    setSelectedSlot(null);
    setStep('course');
  };

  const chooseCourse = (c: BookingCourse) => {
    setCourse(c);
    setSelectedDate(null);
    setSelectedSlot(null);
    setStep('date');
    // セラピストの出勤日を取得。
    if (therapist) {
      setDaysLoading(true);
      getTherapistScheduleDays(therapist.id)
        .then((d) => setDays(d))
        .finally(() => setDaysLoading(false));
    }
  };

  const chooseDate = async (date: string) => {
    if (!therapist || !course) return;
    setSelectedDate(date);
    setSelectedSlot(null);
    setStep('time');
    setSlotsLoading(true);
    try {
      const s = await getSlots(therapist.id, date, course.durationMin);
      setSlots(s);
    } finally {
      setSlotsLoading(false);
    }
  };

  const reloadSlots = async () => {
    if (!therapist || !course || !selectedDate) return;
    setSlotsLoading(true);
    try {
      const s = await getSlots(therapist.id, selectedDate, course.durationMin);
      setSlots(s);
    } finally {
      setSlotsLoading(false);
    }
  };

  const chooseSlot = (slot: Slot) => {
    if (slot.state !== 'open') return;
    setSelectedSlot(slot);
    setStep('info');
  };

  const goToConfirm = () => {
    setFormError('');
    if (!customerName.trim()) {
      setFormError('お名前を入力してください');
      return;
    }
    if (!/^\d{6,20}$/.test(normalizePhone(customerTel))) {
      setFormError('電話番号は数字とハイフンで正しく入力してください');
      return;
    }
    setStep('confirm');
  };

  const submit = async () => {
    if (!therapist || !course || !selectedSlot) return;
    setSubmitting(true);
    setSubmitError('');
    const res = await createBooking({
      salonId,
      therapistId: therapist.id,
      courseName: course.name,
      courseMin: course.durationMin,
      slotStartISO: selectedSlot.startISO,
      customerName: customerName.trim(),
      customerTel: customerTel.trim(),
      note: note.trim(),
      callbackPref,
    });
    setSubmitting(false);

    if (res.ok) {
      setStep('done');
      return;
    }
    if (res.error === 'slot_taken') {
      setSubmitError('申し訳ありません。その枠は直前に埋まりました。別の時間をお選びください。');
      setSelectedSlot(null);
      await reloadSlots();
      setStep('time');
      return;
    }
    if (res.error === 'disabled') {
      setSubmitError('この店舗は現在ネット予約を受け付けていません。');
      return;
    }
    // 悪用ガード（同一電話番号の重複・短時間連投）に該当した場合の案内。
    if (res.error === 'duplicate_booking') {
      setSubmitError('同じ電話番号でのご予約をすでに受け付けています。変更はお店へ直接ご連絡ください。');
      return;
    }
    // ★ 第1705便: 同じ店へのネット予約が短時間に集中したとき（いたずらの守り）→ お店へ電話を案内
    if (res.error === 'salon_busy') {
      setSubmitError(`ただいまネット予約が混み合っています。お手数ですが、お店へ直接お電話ください${phone ? `（${phone}）` : ''}。`);
      return;
    }
    if (res.error === 'rate_limited') {
      setSubmitError('短時間に複数のご予約はできません。しばらく時間をおいてからお試しください。');
      return;
    }
    setSubmitError('予約内容に不備があります。最初からやり直してください。');
  };

  // ── 表示用ヘルパー ──
  const brandGrad = 'linear-gradient(to right,#FB923C,#DB2777)';
  // ★ 第2078便（コネクト様）: カードは白なので文字色を固定する。ページの文字色はお店のテーマ（暗いテーマは白に近い色）で、
  //   色を指定していない文字・入力欄に打った文字が白いカードの上で見えなかった
  const cardCls = 'rounded-2xl border border-slate-100 shadow-sm p-5 bg-white text-slate-800';
  const selectedSlotLabel = selectedSlot
    ? (() => {
        const day = selectedDate ? formatDateTab(selectedDate, false) : null;
        return day ? `${day.md}(${day.wd}) ${selectedSlot.label}〜` : selectedSlot.label;
      })()
    : '';

  // 直前ガードで弾かれた（openが1つも無い）とき、TEL枠があるか。
  const hasAnyOpen = slots.some((s) => s.state === 'open');
  const visibleSlots = slots.filter((s) => s.state !== 'past');
  // 時グループ化（表示用）。
  const slotsByHour: { hour: string; items: Slot[] }[] = [];
  for (const s of visibleSlots) {
    const h = hourOf(s.label);
    const g = slotsByHour.find((x) => x.hour === h);
    if (g) g.items.push(s);
    else slotsByHour.push({ hour: h, items: [s] });
  }

  return (
    <div className="space-y-4">
      {/* ステップインジケータ（簡易） */}
      {step !== 'done' && (
        <StepIndicator step={step} />
      )}

      {/* 直前予約についての固定案内（フリー予約は電話へ） */}
      {step !== 'done' && (
        <p className="text-[11px] text-slate-400 leading-relaxed text-center">
          ネット予約は「指名予約」のみです。フリー（指名なし）ご希望の場合はお電話ください
          {phone && <>（<a href={`tel:${phone}`} className="text-pink-500 font-bold underline">{phone}</a>）</>}。
        </p>
      )}

      {submitError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 leading-relaxed">
          {submitError}
        </div>
      )}

      {/* ── STEP 1: セラピスト選択 ── */}
      {step === 'therapist' && (
        <div className={cardCls}>
          <SectionTitle>1. セラピストを選ぶ（指名）</SectionTitle>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3">
            {(showAllTherapists ? therapists : therapists.slice(0, THERAPIST_PREVIEW)).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => chooseTherapist(t)}
                className="flex flex-col items-center gap-2 rounded-xl border border-slate-200 p-3 hover:border-pink-300 hover:bg-pink-50/40 transition-colors"
              >
                {t.profileImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={t.profileImageUrl}
                    alt={t.name}
                    className="w-16 h-16 rounded-full object-cover bg-slate-100"
                  />
                ) : (
                  <span className="w-16 h-16 rounded-full bg-pink-50 text-pink-400 flex items-center justify-center text-xl font-black">
                    {t.name.slice(0, 1)}
                  </span>
                )}
                <span className="text-xs font-bold text-slate-700 text-center break-words">{t.name}</span>
              </button>
            ))}
          </div>
          {!showAllTherapists && therapists.length > THERAPIST_PREVIEW && (
            <button
              type="button"
              onClick={() => setShowAllTherapists(true)}
              className="mt-3 w-full rounded-xl border border-pink-200 bg-white py-2.5 text-sm font-bold text-pink-600 hover:bg-pink-50 transition-colors"
            >
              一覧を見る（全{therapists.length}名）
            </button>
          )}
        </div>
      )}

      {/* ── STEP 2: コース選択 ── */}
      {step === 'course' && (
        <div className={cardCls}>
          <BackBar onBack={() => setStep('therapist')} label={`指名：${therapist?.name ?? ''}`} />
          <SectionTitle>2. コースを選ぶ</SectionTitle>
          <div className="space-y-2 mt-3">
            {courses.map((c, i) => (
              <button
                key={`${c.name}-${i}`}
                type="button"
                onClick={() => chooseCourse(c)}
                className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 hover:border-pink-300 hover:bg-pink-50/40 transition-colors text-left"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-700 break-words">{c.name}</p>
                  <p className="text-xs text-slate-400 mt-0.5">{c.durationMin}分</p>
                </div>
                {c.price && <span className="text-sm font-bold text-pink-600 flex-shrink-0">{c.price}</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── STEP 3: 日付選択 ── */}
      {step === 'date' && (
        <div className={cardCls}>
          <BackBar onBack={() => setStep('course')} label={`${therapist?.name ?? ''}／${course?.name ?? ''}（${course?.durationMin}分）`} />
          <SectionTitle>3. 日付を選ぶ</SectionTitle>
          {daysLoading ? (
            <p className="text-xs text-slate-400 mt-3">出勤日を読み込み中...</p>
          ) : days.length === 0 ? (
            <p className="text-xs text-slate-400 mt-3">
              当日〜7日先で出勤予定がありません。お手数ですがお電話にてお問い合わせください。
            </p>
          ) : (
            // モバイルは4列で折り返し、sm+ は7列で横いっぱいに均等配置
            <div className="grid grid-cols-4 sm:grid-cols-7 gap-2 mt-3">
              {days.map((d) => {
                const t = formatDateTab(d.date, d.date === businessToday);
                return (
                  <button
                    key={d.date}
                    type="button"
                    onClick={() => chooseDate(d.date)}
                    className="flex flex-col items-center gap-0.5 rounded-xl border border-slate-200 px-1 py-3 hover:border-pink-300 hover:bg-pink-50/40 transition-colors"
                  >
                    {t.today
                      ? <span className="text-[9px] font-bold text-pink-500">今日</span>
                      : <span className="text-[9px]">&nbsp;</span>}
                    <span className="text-sm font-bold text-slate-700">{t.md}</span>
                    <span className={`text-[10px] ${t.wd === '日' ? 'text-rose-400' : t.wd === '土' ? 'text-blue-400' : 'text-slate-400'}`}>({t.wd})</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── STEP 4: 時間グリッド ── */}
      {step === 'time' && (
        <div className={cardCls}>
          <BackBar onBack={() => setStep('date')} label={selectedDate ? `${formatDateTab(selectedDate, false).md}（${formatDateTab(selectedDate, false).wd}）／${course?.name}` : ''} />
          <SectionTitle>4. 時間を選ぶ</SectionTitle>
          <p className="text-[11px] text-slate-400 mt-1">
            選べる枠（ピンク）をタップしてください。<span className="text-slate-400">TEL＝直前のためお電話で</span>／×＝空きなし。
          </p>
          {slotsLoading ? (
            <p className="text-xs text-slate-400 mt-3">空き枠を読み込み中...</p>
          ) : visibleSlots.length === 0 ? (
            <p className="text-xs text-slate-400 mt-3">この日に予約できる枠がありません。別の日をお選びください。</p>
          ) : (
            <>
              {!hasAnyOpen && (
                <p className="text-[11px] text-amber-600 mt-3">
                  現在ご予約いただける空き枠がありません。直前のご予約はお電話にてお願いいたします
                  {phone && <>（<a href={`tel:${phone}`} className="font-bold underline">{phone}</a>）</>}。
                </p>
              )}
              <div className="space-y-2 mt-3">
                {slotsByHour.map((g) => {
                  // 00/15/30/45 の4列に整列（欠けている分は空セルで詰めて列を揃える）。
                  const byMinute = new Map(g.items.map((s) => [s.label.slice(3, 5), s]));
                  return (
                    <div key={g.hour} className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-400 w-8 flex-shrink-0 text-right">{g.hour}時</span>
                      <div className="grid grid-cols-4 gap-1.5 flex-1">
                        {['00', '15', '30', '45'].map((mm) => {
                          const s = byMinute.get(mm);
                          if (!s) return <div key={mm} aria-hidden />;
                          if (s.state === 'open') {
                            return (
                              <button
                                key={s.startISO}
                                type="button"
                                onClick={() => chooseSlot(s)}
                                className="rounded-lg border border-pink-300 bg-pink-50 text-pink-700 text-xs font-bold py-2 hover:bg-pink-100 transition-colors text-center"
                              >
                                {s.label}
                              </button>
                            );
                          }
                          if (s.state === 'tel') {
                            return (
                              <span
                                key={s.startISO}
                                className="rounded-lg border border-slate-200 bg-slate-50 text-slate-400 text-xs font-bold py-2 cursor-not-allowed text-center"
                                title="直前のためお電話でご予約ください"
                              >
                                {s.label}<span className="ml-0.5 text-[9px]">TEL</span>
                              </span>
                            );
                          }
                          // full
                          return (
                            <span
                              key={s.startISO}
                              className="rounded-lg border border-slate-200 bg-slate-100 text-slate-300 text-xs font-bold py-2 cursor-not-allowed text-center"
                            >
                              {s.label}<span className="ml-0.5">×</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* ── STEP 5: 客情報入力 ── */}
      {step === 'info' && (
        <div className={cardCls}>
          <BackBar onBack={() => setStep('time')} label={selectedSlotLabel} />
          <SectionTitle>5. お客様情報</SectionTitle>
          <div className="space-y-3 mt-3">
            <div>
              <label htmlFor="book-name" className="block text-[11px] font-bold text-slate-500 mb-1">お名前 <span className="text-rose-400">必須</span></label>
              <input
                id="book-name"
                type="text"
                autoComplete="name"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                maxLength={BOOKING_NAME_MAX}
                placeholder="例）福岡 太郎"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
              />
            </div>
            <div>
              <label htmlFor="book-tel" className="block text-[11px] font-bold text-slate-500 mb-1">電話番号 <span className="text-rose-400">必須</span></label>
              <input
                id="book-tel"
                type="tel"
                autoComplete="tel"
                value={customerTel}
                onChange={(e) => setCustomerTel(e.target.value)}
                placeholder="例）090-1234-5678"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
              />
            </div>
            {/* ご連絡（お電話・SMS）の希望時間帯（任意・デフォルト「希望なし」） */}
            <div>
              <span id="book-callback-pref-label" className="block text-[11px] font-bold text-slate-500 mb-1">ご連絡の希望時間帯（任意）</span>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="book-callback-pref-label">
                {CALLBACK_PREF_OPTIONS.map((o) => (
                  <label
                    key={o.slug}
                    className={`cursor-pointer rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                      callbackPref === o.slug
                        ? 'border-pink-400 bg-pink-50 text-pink-700'
                        : 'border-slate-200 bg-slate-50/50 text-slate-500 hover:border-pink-200'
                    }`}
                  >
                    <input
                      type="radio"
                      name="callbackPref"
                      value={o.slug}
                      checked={callbackPref === o.slug}
                      onChange={() => setCallbackPref(o.slug)}
                      className="sr-only"
                    />
                    {o.label}
                  </label>
                ))}
              </div>
            </div>
            {/* ご連絡についての注意書き（固定文言）。
                2026-08-21: 可否の連絡が「電話のみ」→「電話またはSMS」になったため改訂。
                電話のルールは従来どおり。SMSは返信が確認できない場合に一旦キャンセルとする旨を明記。
                キャンセルまでの具体的な時間は、店舗ごとの運用差に対応できるよう意図的に書かない。 */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-[11px] text-amber-800 leading-relaxed">
              <p className="font-bold mb-1">ご連絡について</p>
              <p>ご予約の可否をお伝えするため、店舗よりお電話またはSMSにてご連絡いたします。</p>
              <ul className="mt-1 space-y-1 list-disc pl-4">
                <li>
                  <span className="font-bold">お電話に出られなかった場合、当店からの掛け直しはいたしません。</span>
                  その際は、ご予約が確定していた場合でも予約枠を解放させていただきます。
                </li>
                <li>
                  <span className="font-bold">SMSにご返信をいただけない場合は、ご予約を一旦キャンセルとさせていただきます。</span>
                  改めてご予約いただくことは可能です。
                </li>
              </ul>
              <p className="mt-1">恐れ入りますが、できるだけ早めにご対応いただけますようお願いいたします。</p>
            </div>
            {/* 料金についての注意書き（固定文言） */}
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-[11px] text-amber-800 leading-relaxed">
              <p className="font-bold mb-1">料金について</p>
              <p>
                コース料金のほかに、別途指名料等が必要となる場合があります。総額はご連絡の際にお伝えいたします。
              </p>
            </div>
            <div>
              <label htmlFor="book-note" className="block text-[11px] font-bold text-slate-500 mb-1">備考（任意）</label>
              <textarea
                id="book-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={BOOKING_NOTE_MAX}
                rows={3}
                placeholder="ご要望などありましたらご記入ください"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
              />
            </div>
            {formError && <p className="text-xs text-rose-600">{formError}</p>}
            <button
              type="button"
              onClick={goToConfirm}
              className="w-full rounded-xl text-white font-bold py-3 text-sm shadow-sm hover:brightness-105 transition-all"
              style={{ background: brandGrad }}
            >
              確認画面へ
            </button>
          </div>
        </div>
      )}

      {/* ── STEP 6: 確認 ── */}
      {step === 'confirm' && (
        <div className={cardCls}>
          <BackBar onBack={() => setStep('info')} label="内容を確認" />
          <SectionTitle>6. ご予約内容の確認</SectionTitle>
          <dl className="mt-3 space-y-2 text-sm">
            <Row label="店舗" value={salonName} />
            <Row label="セラピスト" value={therapist?.name ?? ''} />
            <Row label="コース" value={`${course?.name ?? ''}（${course?.durationMin}分）${course?.price ? ` / ${course.price}` : ''}`} />
            <Row label="日時" value={selectedSlotLabel} />
            <Row label="お名前" value={customerName} />
            <Row label="電話番号" value={customerTel} />
            <Row label="ご連絡希望" value={callbackPrefLabel(callbackPref)} />
            {note.trim() && <Row label="備考" value={note} />}
          </dl>
          <p className="text-[11px] text-slate-400 leading-relaxed mt-3">
            送信後、店舗が内容を確認し、お電話またはSMSにてご予約を確定いたします（この時点ではまだ確定ではありません）。
          </p>
          {/* ★ 第1705便: お名前と電話番号を預かるので、個人情報の扱いの案内を送信ボタンの近くに */}
          <p className="text-[11px] text-slate-400 leading-relaxed mt-2">
            ご入力いただいたお名前・電話番号は、ご予約の確認のために店舗へお伝えします。送信により
            <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-pink-500 underline">プライバシーポリシー</a>
            に同意したものとします。
          </p>
          <button
            type="button"
            onClick={submit}
            disabled={submitting}
            className="w-full mt-4 rounded-xl text-white font-bold py-3 text-sm shadow-sm hover:brightness-105 transition-all disabled:opacity-60"
            style={{ background: brandGrad }}
          >
            {submitting ? '送信中...' : 'この内容で予約リクエストを送る'}
          </button>
        </div>
      )}

      {/* ── STEP 7: 完了 ── */}
      {step === 'done' && (
        <div className={`${cardCls} text-center space-y-3`}>
          <div className="mx-auto w-14 h-14 rounded-full flex items-center justify-center" style={{ background: brandGrad }}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 6L9 17l-5-5" />
            </svg>
          </div>
          <p className="text-sm font-black text-slate-700">予約リクエストを受け付けました</p>
          <p className="text-xs text-slate-500 leading-relaxed">
            こちらはまだ予約確定ではありません。<br />
            店舗が内容を確認し、お電話またはSMSにてご予約を確定いたします。
          </p>
          <div className="rounded-xl bg-slate-50 p-3 text-left text-xs text-slate-600 space-y-1">
            <p><span className="text-slate-400">店舗：</span>{salonName}</p>
            <p><span className="text-slate-400">セラピスト：</span>{therapist?.name}</p>
            <p><span className="text-slate-400">コース：</span>{course?.name}（{course?.durationMin}分）</p>
            <p><span className="text-slate-400">日時：</span>{selectedSlotLabel}</p>
          </div>
          {/* ★ 第1705便: お客様にはメールの控えが届かないので、連絡が来ないときの行き先をここに残す */}
          <div className="rounded-xl border border-pink-100 bg-pink-50/50 p-3 text-left text-xs text-slate-600 leading-relaxed space-y-1.5">
            <p>
              お店からご連絡がない場合や、変更・キャンセルをご希望の場合は、お店へ直接お電話ください。
            </p>
            {phone && (
              <a
                href={`tel:${phone}`}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-white border border-pink-200 py-2.5 text-sm font-black text-pink-600"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M5 4h3.2l1.6 4.2-2 1.3a11 11 0 0 0 5.7 5.7l1.3-2L19 14.8V18a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 3 6.2 2 2 0 0 1 5 4z" />
                </svg>
                {phone}
              </a>
            )}
            <p className="text-[11px] text-slate-400">ご予約内容の控えはお送りしていません。この画面のスクリーンショットを保存しておくと安心です。</p>
          </div>
        </div>
      )}
    </div>
  );
}

function StepIndicator({ step }: { step: Step }) {
  const order: Step[] = ['therapist', 'course', 'date', 'time', 'info', 'confirm'];
  const labels: Record<string, string> = {
    therapist: '指名', course: 'コース', date: '日付', time: '時間', info: '入力', confirm: '確認',
  };
  const idx = order.indexOf(step);
  return (
    <div className="flex items-center justify-center gap-1 text-[10px]">
      {order.map((s, i) => (
        <div key={s} className="flex items-center gap-1">
          <span className={`px-1.5 py-0.5 rounded-full font-bold ${i <= idx ? 'text-white' : 'text-slate-400 bg-slate-100'}`} style={i <= idx ? { background: 'linear-gradient(to right,#FB923C,#DB2777)' } : undefined}>
            {labels[s]}
          </span>
          {i < order.length - 1 && <span className="text-slate-300">›</span>}
        </div>
      ))}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-sm font-black text-slate-700">{children}</h2>;
}

function BackBar({ onBack, label }: { onBack: () => void; label: string }) {
  return (
    <div className="flex items-center gap-2 mb-3 pb-3 border-b border-slate-100">
      <button type="button" onClick={onBack} className="text-xs font-bold text-slate-400 hover:text-pink-500 transition-colors flex-shrink-0">
        ← 戻る
      </button>
      {label && <span className="text-xs text-slate-500 truncate">{label}</span>}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <dt className="text-slate-400 w-20 flex-shrink-0 text-xs pt-0.5">{label}</dt>
      <dd className="text-slate-700 font-bold min-w-0 break-words whitespace-pre-wrap">{value}</dd>
    </div>
  );
}
