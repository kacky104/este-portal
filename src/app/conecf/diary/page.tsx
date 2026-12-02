'use client';

import { ConecfShell } from '../ConecfShell';
import { DiaryTargets } from '@/app/mypage/media/DiaryTargets';
import { useToast } from '@/app/components/useToast';
import { useConecfHref } from '../ConecfBase';
import { DiaryMixedPanel } from './DiaryMixedPanel';

// コネックエフ「写メ日記転送」（第402便・1f）。★ 中身はフクエスリンクの「写メ日記の投稿先」と同じ部品。
// ★ 写メ日記を書くのは、これまでどおりフクエス（マイページ・セラピスト本人）。

export default function ConecfDiaryPage() {
  const { toast, showToast } = useToast();
  const href = useConecfHref();
  return (
    <ConecfShell current="diary" title="写メ日記転送" toast={toast}>
      {(a) => (
        <div className="space-y-3">
          {/* ★ 第1265便（カッキーさん）: 移行期間（切り替えてから30日＋延長）。駅ちかに書いた写メ日記を、フクエスで1度投稿するまで載せる */}
          <DiaryMixedPanel onToast={showToast} sitesHref={href('/sites')} homeHref={href('/')} />
          {/* ★ 第872便（カッキーさん）: フクエスでの投稿が必須・セラピストページと連携しないと送れない、をはっきり書く */}
          <div className="text-[13.5px] text-slate-600 bg-white border border-slate-200 px-4 py-2.5 leading-relaxed space-y-0.5">
            <p>・写メ日記は、<b className="font-bold text-slate-800">フクエスでの投稿が必須</b>です。フクエスに投稿した写メ日記を、ここで決めたサイトへ転送します。</p>
            <p>・<b className="font-bold text-slate-800">セラピストページと連携した方だけ</b>写メ日記を送れます（連携はプロフィール編集から）。</p>
          </div>
          <DiaryTargets
            salonId={a.salonId}
            onToast={showToast}
            therapistEditOrigin="https://fukues.com"
            therapistEditHref={(tid) => href(`/girls/${tid}?tab=diary`)}
            showCastLink
            notSwitched={!a.enabledAt}
            esutamaPanel={
              /* ★ 第2076便（カッキーさん 12/2・オイルクエスト様／コネクト様の声）: ご本人の了承を1人ずつ記録する欄をなくした。
                 エステ魂の管理画面から魂セラピストに入れる＝店舗様が管理するもの。了承は見ずに、結びついている方へ送る（写メNote と同じ） */
              <div className="border border-slate-200 bg-white px-4 py-3 text-[13.5px] leading-relaxed text-slate-600 space-y-1">
                <p>エステ魂へは、フクエスで投稿した写メ日記を、エステ魂の登録と結びついている方の「魂セラピスト」から送ります。<b className="font-bold text-slate-800">1人ずつの登録や了承の記録は要りません。</b></p>
                <p>魂セラピストをまだ始めていない方には送れません（エステ魂の管理画面から始められます）。即セラも同じ方が対象です。</p>
              </div>
            }
          />
        </div>
      )}
    </ConecfShell>
  );
}
