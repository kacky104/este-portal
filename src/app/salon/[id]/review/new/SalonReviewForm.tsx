'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CardLink } from '@/components/CardLink';
import { createClient } from '@/app/lib/supabase/client';
import { submitReview } from '@/app/actions/reviews';
import { StarRatingInput } from '@/app/components/StarRatingInput';
import { useHydrated } from '@/lib/useHydrated';
import { POINT_FIRST_REVIEW, POINT_VISIT_NOTE, REVIEW_BODY_MIN, reviewBodyLength } from '@/lib/points';

// 店舗単位の口コミ投稿フォーム（クライアント）。components/ReviewForm.tsx とは別物。
// マウント時にログイン判定し、未ログインなら案内＋導線、ログイン済みならフォームを表示。
// ISR を壊さないよう判定・送信はすべてここで行う。<form> タグは使わず onClick で送信。

const BODY_MAX = 2000;

// JST の今日（'YYYY-MM-DD'）。date input の max と既定値に使う。
function todayJST(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

export function SalonReviewForm({
  salonId,
  salonName,
  therapists,
  storeLevel = false,
  firstReviewBonus = false,
}: {
  salonId: number;
  salonName: string;
  therapists: { id: number; name: string }[];
  /** 無料掲載枠（第368便）＝セラピスト選択なしの店舗宛て口コミ。 */
  storeLevel?: boolean;
  /** ★ 第1450便: はじめての口コミのポイント（承認後）の対象の会員か（サーバーが判定） */
  firstReviewBonus?: boolean;
}) {
  const mounted = useHydrated();
  const [loggedIn, setLoggedIn] = useState(false);

  const [therapistId, setTherapistId] = useState<number | ''>('');
  const [service, setService] = useState(0);
  const [technique, setTechnique] = useState(0);
  const [reception, setReception] = useState(0);
  const [visitedOn, setVisitedOn] = useState('');
  const [body, setBody] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const today = todayJST();

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const supabase = createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (active) setLoggedIn(!!user);
      } catch {
        // 失敗時は未ログイン扱い（フォームを出さないだけ）。
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  if (!mounted) return null;

  // 未ログイン：案内＋ログイン/新規登録への導線（このサイトの認証は /login のタブ切替）。
  if (!loggedIn) {
    return (
      <div className="bg-white border border-pink-100 rounded-2xl p-6 text-center shadow-sm">
        <p className="text-sm text-slate-600 mb-4">口コミの投稿には会員登録が必要です</p>
        <div className="flex items-center justify-center gap-3">
          <Link
            href="/login"
            className="inline-block px-5 py-2.5 rounded-xl text-white font-bold text-sm shadow-sm"
            style={{ background: 'linear-gradient(95deg,#FB923C,#DB2777)' }}
          >
            ログイン
          </Link>
          <Link
            href="/login"
            className="inline-block px-5 py-2.5 rounded-xl border border-pink-300 text-pink-600 font-bold text-sm hover:bg-pink-50 transition-colors"
          >
            新規登録
          </Link>
        </div>
      </div>
    );
  }

  // 送信完了。
  if (done) {
    return (
      <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-6 text-center shadow-sm space-y-4">
        <p className="text-sm text-emerald-700 font-medium">
          投稿ありがとうございます。運営の承認後に公開されます。
        </p>
        {firstReviewBonus && (
          <p className="text-sm font-bold text-pink-600">承認されると {POINT_FIRST_REVIEW}pt が付きます（はじめての口コミのみ）</p>
        )}
        <CardLink
          href={`/salon/${salonId}`}
          className="inline-block px-5 py-2.5 rounded-xl text-white font-bold text-sm shadow-sm"
          style={{ background: 'linear-gradient(95deg,#FB923C,#DB2777)' }}
        >
          店舗ページへ戻る
        </CardLink>
      </div>
    );
  }

  const noTherapists = therapists.length === 0;
  const trimmed = body.trim();
  const ratingsOk = service > 0 && technique > 0 && reception > 0;
  const canSubmit =
    // ★ 店舗宛て（storeLevel・第368便）はセラピスト選択が無いので、その条件を課さない。
    (storeLevel || (!noTherapists && therapistId !== '')) &&
    ratingsOk &&
    visitedOn !== '' &&
    visitedOn <= today &&
    reviewBodyLength(trimmed) >= REVIEW_BODY_MIN && // ★ 第1450便: 50文字以上
    trimmed.length <= BODY_MAX &&
    !submitting;

  const handleSubmit = async () => {
    // canSubmit が true の時点で therapistId は number に確定している。
    if (!canSubmit) return;
    setSubmitting(true);
    setError('');
    try {
      await submitReview({
        salonId,
        therapistId: storeLevel ? null : Number(therapistId),
        ratingService: service,
        ratingTechnique: technique,
        ratingReception: reception,
        visitedOn,
        body: trimmed,
      });
      setDone(true);
    } catch (e) {
      setError(
        e instanceof Error && e.message
          ? e.message
          : '投稿に失敗しました。時間をおいて再度お試しください。',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const labelClass = 'text-[13px] font-bold text-slate-700 block mb-2';

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-6">
      <p className="text-sm text-slate-500">
        <span className="font-bold text-slate-700">{salonName}</span>
        {storeLevel ? ' への口コミ（この店舗への口コミ）を投稿します。' : ' への口コミを投稿します。'}
      </p>

      {/* 1. 誰への口コミか（★ 店舗宛て＝storeLevel のときは欄ごと出さない・第368便） */}
      {!storeLevel && (
        <div>
          <label htmlFor="review-therapist" className={labelClass}>誰への口コミですか？</label>
          {noTherapists ? (
            <p className="text-sm text-rose-500 bg-rose-50 border border-rose-100 rounded-xl px-3 py-2">
              在籍セラピストがいません。
            </p>
          ) : (
            <select
              id="review-therapist"
              value={therapistId}
              onChange={(e) => setTherapistId(e.target.value === '' ? '' : Number(e.target.value))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
            >
              <option value="">セラピストを選択してください</option>
              {therapists.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* 2. 3軸の星 */}
      <div>
        <span id="review-rating-label" className={labelClass}>評価</span>
        <div className="space-y-2.5" role="group" aria-labelledby="review-rating-label">
          <StarRatingInput value={service} onChange={setService} label="接客" />
          <StarRatingInput value={technique} onChange={setTechnique} label="施術" />
          <StarRatingInput value={reception} onChange={setReception} label="受付対応" />
        </div>
      </div>

      {/* 3. 来店日 */}
      <div>
        <label htmlFor="visitedOn" className={labelClass}>
          来店日
        </label>
        <input
          id="visitedOn"
          type="date"
          value={visitedOn}
          max={today}
          onChange={(e) => setVisitedOn(e.target.value)}
          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
        />
        <p className="text-[11px] text-slate-400 mt-1">※ 今日以前の日付を選んでください。</p>
      </div>

      {/* 4. 本文 */}
      <div>
        <label htmlFor="body" className={labelClass}>
          本文
        </label>
        {/* ★ 第1450便: 50文字以上 */}
        <p className="text-[12px] text-slate-500 -mt-1 mb-1.5">{REVIEW_BODY_MIN}文字以上でお書きください。</p>
        <textarea
          id="body"
          rows={5}
          value={body}
          maxLength={BODY_MAX}
          onChange={(e) => setBody(e.target.value)}
          placeholder="施術やサービスの感想を入力してください。"
          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200 resize-none"
        />
        {(() => {
          const n = reviewBodyLength(trimmed);
          return (
            <p className={`text-[11px] mt-1 text-right ${n < REVIEW_BODY_MIN ? 'text-amber-600 font-bold' : 'text-slate-400'}`}>
              {n}文字{n < REVIEW_BODY_MIN ? `／あと${REVIEW_BODY_MIN - n}文字で投稿できます` : `（残り ${BODY_MAX - body.length} 文字）`}
            </p>
          );
        })()}
      </div>

      {error && (
        <p className="text-xs text-rose-500 bg-rose-50 border border-rose-100 rounded-xl px-3 py-2">
          {error}
        </p>
      )}

      {/* ★ 第1450便: はじめての口コミのポイント（対象の会員だけ） */}
      {firstReviewBonus && (
        <p className="rounded-xl border border-pink-100 bg-pink-50 px-3 py-2 text-[12.5px] leading-relaxed text-pink-700">
          🎁 <b>はじめての口コミで {POINT_FIRST_REVIEW}pt</b>{POINT_VISIT_NOTE ? `（${POINT_VISIT_NOTE}）` : ''}。運営の承認後に付きます。
        </p>
      )}

      {/* 5. 送信 */}
      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!canSubmit}
          className="px-6 py-2.5 rounded-xl text-white font-bold text-sm shadow-sm disabled:opacity-50 transition-opacity"
          style={{ background: 'linear-gradient(95deg,#FB923C,#DB2777)' }}
        >
          {submitting ? '送信中...' : '口コミを投稿'}
        </button>
      </div>
    </div>
  );
}
