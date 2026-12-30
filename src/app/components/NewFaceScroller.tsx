'use client';

import { CardLink } from '@/components/CardLink';
// 「出勤中のセラピスト」と同じ Card・同じスクロール体裁を流用（改変しない）。
import { Card, MoreCard, type TherapistItem } from '@/app/components/TherapistScroller';

// トップのサロン一覧30枚目直下に挿入する「新人セラピスト一覧」セクション。
// 「出勤中のセラピスト」と同構造（グラデ縦バー＋タイトル＋右上「一覧を見る →」）＋ TherapistScroller と同じ
// overflow-x-auto / scrollbar-pink のカード横スクロール。データは page.tsx が ISR で取得して props で渡す。
// 0件は呼び出し側（page.tsx）で insertBlocks に積まないため通常ここへは来ないが、念のため空ガードも持つ。
// ★ moreImageUrl（第218便）: 末尾「一覧を見る」カードの画像（出勤中と同じもの）。
export function NewFaceScroller({ therapists, moreImageUrl = null }: { therapists: TherapistItem[]; moreImageUrl?: string | null }) {
  if (therapists.length === 0) return null;

  return (
    <div>
      {/* セクション見出し（「出勤中のセラピスト」と同一マークアップ：グラデ縦バー＋タイトル＋右端「一覧を見る →」） */}
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-3">
          {/* 新人＝NEW（緑）に合わせ、縦バー・見出し文字とも emerald→lime のグラデに（#10B981→#84CC16） */}
          <div className="w-1 h-6 rounded-full bg-gradient-to-b from-emerald-500 to-lime-500" />
          <h2
            className="text-xl font-bold"
            style={{
              background: 'linear-gradient(to right, #10B981, #84CC16)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              backgroundClip: 'text',
              color: 'transparent',
            }}
          >
            新人セラピスト一覧
          </h2>
        </div>
        {/* タイトル行の右端に「もっと見る →」（スマホ・PC 共通表示。末尾カードでも導線を確保） */}
        <CardLink
          href="/therapist/new"
          className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold flex-shrink-0 whitespace-nowrap"
          style={{
            background: 'linear-gradient(to right, #10B981, #84CC16)',
            WebkitBackgroundClip: 'text',
            backgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            color: 'transparent',
          }}
        >
          もっと見る →
        </CardLink>
      </div>

      {/* カード横スクロール（TherapistScroller と同じ overflow-x-auto ＋ scrollbar-pink） */}
      <div className="flex gap-[3px] sm:gap-3 overflow-x-auto pb-4 scrollbar-pink w-full">
        {therapists.map((t, i) => <Card key={t.id} therapist={t} index={i} showAge />)}

        {/* 末尾：新人一覧ページへの「一覧を見る」カード（出勤中列と同じ体裁） */}
        <MoreCard href="/therapist/new" imageUrl={moreImageUrl} />
      </div>
    </div>
  );
}
