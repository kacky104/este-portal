'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { XPostTime } from './XTimeAgo';
import { deleteMyXPost, pinMyXPost } from '@/app/actions/xPost'; // ★ 第984便: 削除・固定はサーバー経由
import { VerifiedBadge } from './VerifiedBadge';
import { XImageLightbox } from './XImageLightbox';
import { PostBody } from './PostBody';
import { XComposer } from './XComposer';
import { RepostIcon } from './RepostIcon';
import { useMe } from './XMeProvider';
import { safeHref, linkDomain } from './xLink';
import type { XPost } from './xPosts';


const KIND_LABEL: Record<string, string> = {
  user: 'ユーザー',
  therapist: 'セラピスト',
  shop: 'お店',
  official: '運営',
};

// 画像1〜4枚のグリッド（写メ日記のグリッド作法を参考に。1枚=単独、2/4枚=2列、3枚=先頭大）。
// 各画像クリックでライトボックス（全画面拡大）を開く。クリックした画像のインデックスを渡し、
// 複数枚なら拡大したまま左右ナビできる（XImageLightbox 側で対応）。
function ImageGrid({
  images,
  imageLinks,
  alt,
  onImageClick,
}: {
  images: string[];
  imageLinks?: (string | null)[] | null; // ★ 第1015便: 画像ごとのリンク先（あればタップで拡大ではなくそのページへ）
  alt: string;
  onImageClick: (index: number) => void;
}) {
  if (images.length === 0) return null;
  const linkOf = (i: number) => (imageLinks && imageLinks[i]) || null;

  // 1枚のときは正方形トリミングをやめ、元のアスペクト比のまま表示（縦長対策に max-h で頭打ち）。
  if (images.length === 1) {
    return (
      <div className="mt-2 overflow-hidden" style={{ borderRadius: 12 }}>
        {linkOf(0) ? (
          <Link href={linkOf(0)!} onClick={(e) => e.stopPropagation()} className="relative bg-[color:var(--x-inset)] block w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img loading="lazy" decoding="async" src={images[0]} alt={`${alt}-1`} className="w-full h-auto max-h-[80vh] object-contain" />
          </Link>
        ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onImageClick(0);
          }}
          aria-label={`${alt}の画像1を拡大表示`}
          className="relative bg-[color:var(--x-inset)] cursor-zoom-in p-0 border-0 block w-full"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img loading="lazy" decoding="async" src={images[0]} alt={`${alt}-1`} className="w-full h-auto max-h-[80vh] object-contain" />
        </button>
        )}
      </div>
    );
  }

  // 複数枚（2〜4枚）は従来どおり正方形グリッド（3枚=先頭大）。
  const cls = 'grid-cols-2';
  return (
    <div className={`mt-2 grid ${cls} gap-1 overflow-hidden`} style={{ borderRadius: 12 }}>{/* ★ 第1019便: 投稿画像は角丸（直角化ルールの対象外） */}
      {images.slice(0, 4).map((src, i) => {
        const shape = images.length === 3 && i === 0 ? 'row-span-2 aspect-[1/2]' : 'aspect-square';
        const href = linkOf(i);
        if (href) {
          // ★ 第1015便: リンク付きの画像はタップでそのページへ（拡大はしない）
          return (
            <Link key={i} href={href} onClick={(e) => e.stopPropagation()} className={`relative bg-[color:var(--x-inset)] block w-full ${shape}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img loading="lazy" decoding="async" src={src} alt={`${alt}-${i + 1}`} className="absolute inset-0 w-full h-full object-cover" />
            </Link>
          );
        }
        return (
        <button
          type="button"
          key={i}
          onClick={(e) => {
            e.stopPropagation();
            onImageClick(i);
          }}
          aria-label={`${alt}の画像${i + 1}を拡大表示`}
          className={`relative bg-[color:var(--x-inset)] cursor-zoom-in p-0 border-0 block w-full ${shape}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img loading="lazy" decoding="async" src={src} alt={`${alt}-${i + 1}`} className="absolute inset-0 w-full h-full object-cover" />
        </button>
        );
      })}
    </div>
  );
}

export function XPostCard({
  post,
  liked,
  likeCount,
  following,
  showFollow,
  likePending,
  followPending,
  onToggleLike,
  onToggleFollow,
  saved,
  savePending,
  onToggleSave,
  reposted = false,
  repostCount = 0,
  repostPending = false,
  onToggleRepost,
  repostLabel,
  showReplyLink = true,
  clampBody = true,
  flat = false,
  moderation,
  pinnedLabel = false,
  prefLabel,
}: {
  // ★ 第2279便: 都道府県の印（全国版の見本 /zenkoku/x だけが渡す。渡さなければ出ない＝今の /x は変わらない）。
  prefLabel?: string;
  post: XPost;
  liked: boolean;
  likeCount: number;
  following: boolean;
  showFollow: boolean; // フォローボタンを描画するか（投稿主が therapist/shop かつ自分以外・自分が therapist でない 等の条件で親が判定）
  likePending: boolean;
  followPending: boolean;
  onToggleLike: (post: XPost) => void;
  onToggleFollow: (authorId: string) => void;
  // 保存（ブックマーク）。onToggleSave を渡したときだけ保存ボタンを描画する（未指定の呼び出し元は従来どおり非表示）。
  saved?: boolean;
  savePending?: boolean;
  onToggleSave?: (post: XPost) => void;
  // リポスト。onToggleRepost を渡したときだけリポストボタンを描画する（未指定の呼び出し元は従来どおり非表示）。
  // 自分の投稿にはボタンを出さない（isOwn で判定）。件数の出し方はいいねに一致（常に数字を表示）。
  reposted?: boolean;
  repostCount?: number;
  repostPending?: boolean;
  onToggleRepost?: (post: XPost) => void;
  // 値があればカード上部に「RepostIcon 小＋グレーテキストで {repostLabel}」を描画（例:「◯◯ さんがリポスト」）。
  repostLabel?: string;
  // タイムライン/プロフィールでは true（タップで投稿詳細へ）。投稿詳細ページ内のカードでは false にして
  // リプライ件数を静的表示にする（リプライへの個別返信導線を作らず＝1階層フラットを維持）。
  showReplyLink?: boolean;
  // 本文の行数クランプ（8行＋「続きを読む」）。一覧系は既定 true。投稿単体ページのメイン投稿だけ
  // false を渡して全文表示にする（リプライ一覧のカードは既定 true のままクランプ）。
  clampBody?: boolean;
  // X風の全幅行モード（2026-07-10 本採用）。true で浮遊カードの装飾（角丸・影）を外し
  // 全幅の行として描画する（区切り線は親コンテナの divide-y が担当）。タイムラインのみで使用。
  flat?: boolean;
  // 「…」ドロワー（フォロー切替/保存/通報）。★ 第990便: ミュート・ブロックは廃止。渡した呼び出し元（タイムライン）のみ、
  // 自分以外の投稿の右上に「…」ボタンを表示する。未指定の呼び出し元は従来どおり非表示。
  moderation?: {
    onReport: (post: XPost, reason: string) => void;
  };
  // 📌「固定された投稿」ラベル（プロフィール先頭の固定表示用）。true でカード上部に表示。
  pinnedLabel?: boolean;
}) {
  const a = post.author;
  const { me } = useMe();
  const isOwn = !!me && me.id === a.id; // 自分の投稿＝編集/削除メニューを出す

  // ── プロフィール固定（📌・本家X同様）。自分の投稿を1件だけ自分のプロフィール先頭に固定できる。
  // 編集/削除と同じくカード内で自己完結（クライアントRLS更新）。1人1件＝固定時に既存の固定を解除。
  // showReplyLink=false の文脈（投稿詳細＝リプライを含む）ではメニューに出さない（トップレベル専用）。
  const router = useRouter();
  const [pinnedAt, setPinnedAt] = useState<string | null>(post.pinnedAt ?? null);
  const onTogglePin = async () => {
    setMenuOpen(false);
    const pin = !pinnedAt;
    // ★ 既存の固定の解除（1人1件）もサーバーでまとめて行う
    let res: Awaited<ReturnType<typeof pinMyXPost>>;
    try { res = await pinMyXPost(a.id, post.id, pin); } catch { res = { ok: false, error: '通信できませんでした。電波のよい場所で、もう一度押してください。' }; }
    if (!res.ok) {
      window.alert(res.error);
      return;
    }
    setPinnedAt(res.pinnedAt);
    // プロフィールページの並び（固定を先頭へ）をサーバー再取得で反映。
    router.refresh();
  };

  // 投稿画像の全画面拡大。クリックした画像のインデックスを保持（null で閉じ）。複数枚は左右ナビ可。
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  // 編集/削除のローカル状態（親の再配線なしで自己完結：編集は override で上書き、削除は非表示）。
  const [menuOpen, setMenuOpen] = useState(false);
  // 「…」ドロワー（自分以外の投稿）。reportStep=true で通報理由の選択ステップ。
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reportStep, setReportStep] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [override, setOverride] = useState<
    Pick<XPost, 'body' | 'images' | 'linkUrl' | 'repliesDisabled' | 'editedAt'> | null
  >(null);
  // 表示は override 反映後の値（body/images/link/編集済みが編集で変わる。author/id/createdAt/replyCount は不変）。
  const view = override ? { ...post, ...override } : post;

  const onDelete = async () => {
    setMenuOpen(false);
    if (!window.confirm('この投稿を削除しますか？\nこの操作は取り消せません。リプライやいいねも一緒に削除されます。')) return;
    let res: Awaited<ReturnType<typeof deleteMyXPost>>;
    try { res = await deleteMyXPost(post.id); } catch { res = { ok: false, error: '通信できませんでした。電波のよい場所で、もう一度押してください。' }; }
    if (!res.ok) {
      window.alert(res.error);
      return;
    }
    setDeleted(true);
  };

  if (deleted) return null;

  return (
    <article
      className={
        flat
          ? 'x-card bg-[color:var(--x-surface)] px-4 py-3'
          : 'x-card rounded-2xl bg-[color:var(--x-surface)] shadow-[0_4px_16px_rgba(109,40,217,0.3)] p-4'
      }
    >
      {/* 📌固定ラベル（プロフィール先頭の固定投稿にだけ表示）。リポストラベルと同じ位置・トーン。 */}
      {pinnedLabel && (
        <div className="flex items-center gap-1.5 text-xs text-[color:var(--x-text-muted)] mb-2 ml-[50px]">
          <span className="flex-shrink-0">📌</span>
          <span className="truncate">固定された投稿</span>
        </div>
      )}

      {/* リポストラベル（値があるときだけ）：カード上部に RepostIcon 小＋グレーテキスト。本文に合わせて軽くインデント。 */}
      {repostLabel && (
        <div className="flex items-center gap-1.5 text-xs text-[color:var(--x-text-muted)] mb-2 ml-[50px]">
          <RepostIcon size={14} className="flex-shrink-0" />
          <span className="truncate">{repostLabel}</span>
        </div>
      )}

      {/* ヘッダー：アバター・名前・@handle・kind・時刻・フォロー（名前/アバターはプロフィールへリンク） */}
      <div className="flex items-start gap-2.5">
        <Link
          href={`/x/u/${a.handle}`}
          className="relative w-10 h-10 rounded-full overflow-hidden border border-[color:var(--x-border)] shadow-sm bg-gradient-to-br from-indigo-300 to-sky-300 flex items-center justify-center flex-shrink-0"
        >
          {a.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img loading="lazy" decoding="async" src={a.avatarUrl} alt={a.displayName} className="w-full h-full object-cover" />
          ) : (
            <span className="text-white font-bold text-sm">{a.displayName.charAt(0) || '?'}</span>
          )}
        </Link>

        <div className="flex-1 min-w-0">
          {/* 1行目：収まらないときは @handle（ID）が先に省略され、名前は極力残す（2026-07-17 仕様変更）。
              名前は flex-shrink-0＋max-w-[70%]（超長い名前のみ省略）、@handle は min-w-0 で先に縮む。 */}
          <div className="flex items-center gap-1.5 min-w-0">
            <Link href={`/x/u/${a.handle}`} className="min-w-0 font-bold text-sm text-[color:var(--x-text-primary)] truncate hover:underline">
              {a.displayName}
            </Link>
            {(a.kind === 'official' || ((a.kind === 'shop' || a.kind === 'therapist') && a.isVerified)) && <VerifiedBadge kind={a.kind} />}
            {/* ★ 第1638便: 投稿の @ID（ユーザー名）は出さない（名前・アイコンからプロフィールへ行ける）
                ★ 第1639便: そのぶん名前は 70% の上限をやめ、行いっぱいまで使う（入らないときだけ「…」） */}
            {/* 種別バッジ：セラピスト・お店は非表示（2026-07-16 仕様変更・ヘッダーの情報量を削減）。
                ユーザー・運営のみ表示。認証バッジ（VerifiedBadge）は従来どおり全種別で表示。 */}
            {a.kind !== 'therapist' && a.kind !== 'shop' && (
              <span className="flex-shrink-0 text-[10px] font-bold text-indigo-500 bg-indigo-50 rounded-full px-1.5 py-0.5">
                {KIND_LABEL[a.kind] ?? a.kind}
              </span>
            )}
            {prefLabel && (
              <span className="flex-shrink-0 text-[10px] font-bold leading-none text-[color:var(--x-text-secondary)] border border-[color:var(--x-border-strong)] rounded px-1 py-[3px]">
                {prefLabel}
              </span>
            )}
            {/* 相対時刻（◯分前）は廃止（2026-07-17 仕様変更・投稿日は右端の…メニュー左隣に表示） */}
          </div>
          {/* 2行目（名前の下・アバター横に収まる）：お店の住所（📍）／セラピストの所属バッジ＋直後に（編集済み）。
              右端寄せ（ml-auto）は間延びするため使わない。住所は truncate（編集済みぶんを除いた幅まで表示）。 */}
          {((a.kind === 'shop' && a.address) || a.affiliatedShop || view.editedAt) && (
            <div className="mt-0.5 flex items-center gap-1.5 min-w-0">
              {a.kind === 'shop' && a.address && (
                <span className="text-[11px] text-[color:var(--x-text-muted)] truncate min-w-0">📍 {a.address}</span>
              )}
              {a.affiliatedShop && (
                <Link
                  href={`/x/u/${a.affiliatedShop.handle}`}
                  className="inline-block flex-shrink-0 text-[10px] font-bold text-emerald-600 bg-emerald-50 rounded-full px-1.5 py-0.5 hover:bg-emerald-100 transition-colors truncate max-w-[70%]"
                >
                  {a.affiliatedShop.displayName}所属
                </Link>
              )}
              {view.editedAt && (
                <span className="flex-shrink-0 text-[10px] text-[color:var(--x-text-muted)]">(編集済み)</span>
              )}
            </div>
          )}
        </div>

        {/* 投稿日（…メニューの左隣）。★ 第1017便・第1092便: 投稿から24時間以内は「◯分前／◯時間前」、それ以降は日付（写メ日記と同じ決まり）。 */}
        <XPostTime iso={post.createdAt} className="flex-shrink-0 text-[11px] text-[color:var(--x-text-muted)] mt-1" />

        {/* フォローボタンは投稿カードから廃止（2026-07-16 仕様変更）。フォロー/解除はドロワーまたはプロフィール画面から。 */}
        {/* 「…」メニュー（自分以外の投稿・moderation 指定時のみ）。X風のドロップダウン（ボタン直下・アイコン付き行）。
            isOwn の編集/削除メニューと同じ「fixedオーバーレイ＋absoluteカード」方式。カード遷移と競合しないよう stopPropagation。 */}
        {!isOwn && moderation && (
          <div className="relative flex-shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDrawerOpen((o) => !o);
                setReportStep(false);
              }}
              aria-label="投稿オプション"
              className="w-8 h-8 -mr-1 -mt-1 rounded-full text-[color:var(--x-text-muted)] hover:bg-[color:var(--x-inset)] hover:text-[color:var(--x-text-secondary)] flex items-center justify-center transition-colors"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </button>
            {drawerOpen && (
              <>
                {/* 画面どこかをタップで閉じる（X と同じ・キャンセル行は置かない） */}
                <button
                  type="button"
                  aria-label="メニューを閉じる"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDrawerOpen(false);
                    setReportStep(false);
                  }}
                  className="fixed inset-0 z-10 cursor-default"
                />
                <div className="absolute right-0 top-9 z-20 w-64 rounded-2xl bg-[color:var(--x-surface)] shadow-[0_4px_24px_rgba(0,0,0,0.25)] border border-[color:var(--x-border)] py-1 overflow-hidden">
                  {!reportStep ? (
                    <>
                      {showFollow && (
                        <MenuRow
                          disabled={followPending}
                          onClick={() => { onToggleFollow(a.id); setDrawerOpen(false); }}
                          label={following ? `@${a.handle} のフォローを解除` : `@${a.handle} をフォロー`}
                          icon={following ? (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="17" y1="8" x2="22" y2="13" /><line x1="22" y1="8" x2="17" y2="13" /></svg>
                          ) : (
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><line x1="19" y1="8" x2="19" y2="14" /><line x1="22" y1="11" x2="16" y2="11" /></svg>
                          )}
                        />
                      )}
                      {onToggleSave && (
                        <MenuRow
                          disabled={!!savePending}
                          onClick={() => { onToggleSave(post); setDrawerOpen(false); }}
                          label={saved ? '保存を解除' : '保存する'}
                          icon={<svg width="18" height="18" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" /></svg>}
                        />
                      )}
                      <MenuRow
                        danger
                        onClick={() => setReportStep(true)}
                        label="投稿を通報"
                        icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></svg>}
                      />
                    </>
                  ) : (
                    <>
                      <p className="px-4 py-2 text-xs font-bold text-[color:var(--x-text-muted)]">通報する理由を選んでください</p>
                      {(['スパム・宣伝', '不適切な内容', 'その他'] as const).map((reason) => (
                        <MenuRow
                          key={reason}
                          onClick={() => {
                            // 誤操作防止：理由選択のあと、送信前にもう一度確認する。
                            if (!window.confirm(`この投稿を「${reason}」として通報しますか？`)) return;
                            moderation.onReport(post, reason);
                            setDrawerOpen(false);
                            setReportStep(false);
                          }}
                          label={reason}
                          icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" /><line x1="4" y1="22" x2="4" y2="15" /></svg>}
                        />
                      ))}
                      <MenuRow
                        muted
                        onClick={() => setReportStep(false)}
                        label="戻る"
                        icon={<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m12 19-7-7 7-7" /></svg>}
                      />
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* 自分の投稿のみ：…メニュー（編集/削除）。カード遷移と競合しないよう stopPropagation。 */}
        {isOwn && (
          <div className="relative flex-shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((o) => !o);
              }}
              aria-label="投稿メニュー"
              className="w-8 h-8 -mr-1 -mt-1 rounded-full text-[color:var(--x-text-muted)] hover:bg-[color:var(--x-inset)] hover:text-[color:var(--x-text-secondary)] flex items-center justify-center transition-colors"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
            </button>
            {menuOpen && (
              <>
                {/* 画面どこかをタップで閉じる */}
                <button
                  type="button"
                  aria-label="メニューを閉じる"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuOpen(false);
                  }}
                  className="fixed inset-0 z-10 cursor-default"
                />
                <div className="absolute right-0 top-9 z-20 w-32 rounded-xl bg-[color:var(--x-surface)] shadow-lg border border-[color:var(--x-border)] py-1 overflow-hidden">
                  {showReplyLink && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePin();
                      }}
                      className="w-full text-left px-3 py-2 text-sm font-medium text-[color:var(--x-text-primary)] hover:bg-[color:var(--x-surface-hover)]"
                    >
                      {pinnedAt ? '固定を解除' : 'TOPに固定'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpen(false);
                      setEditing(true);
                    }}
                    className="w-full text-left px-3 py-2 text-sm font-medium text-[color:var(--x-text-primary)] hover:bg-[color:var(--x-surface-hover)]"
                  >
                    編集
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete();
                    }}
                    className="w-full text-left px-3 py-2 text-sm font-medium text-rose-500 hover:bg-rose-50"
                  >
                    削除
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* 本文（#タグ はリンク化・8行クランプ＋「続きを読む」は PostBody 側で処理）。
          単体ページのメイン投稿だけ clampBody=false で全文表示。 */}
      {view.body && <PostBody text={view.body} clamp={clampBody} />}

      {/* リンク：fukues.com はOGPカード（サムネイル＋タイトル＋説明）、それ以外/未取得はドメインのテキストリンク。
          いずれも新タブで開く。カードの他タップと競合しないよう stopPropagation。 */}
      {safeHref(view.linkUrl) &&
        (view.linkImage ? (
          <a
            href={safeHref(view.linkUrl)!}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="ml-[50px] mt-2 block max-w-full overflow-hidden rounded-2xl border border-[color:var(--x-border)] bg-[color:var(--x-inset)] hover:opacity-95 transition-opacity"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img loading="lazy" decoding="async" src={view.linkImage} alt="" className="w-full aspect-[1.91/1] object-cover" />
            <div className="p-3">
              {view.linkTitle && (
                <div className="text-sm font-bold text-[color:var(--x-text-primary)] line-clamp-2">{view.linkTitle}</div>
              )}
              {view.linkDescription && (
                <div className="mt-0.5 text-[12px] text-[color:var(--x-text-secondary)] line-clamp-2">{view.linkDescription}</div>
              )}
              <div className="mt-1 flex items-center gap-1 text-[11px] text-[color:var(--x-text-muted)]">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
                <span className="truncate">{linkDomain(view.linkUrl!)}</span>
              </div>
            </div>
          </a>
        ) : (
          <a
            href={safeHref(view.linkUrl)!}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="ml-[50px] mt-2 inline-flex items-center gap-1.5 max-w-full text-sm font-medium text-[color:var(--x-accent)] hover:underline"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
            </svg>
            <span className="truncate">{linkDomain(view.linkUrl!)}</span>
          </a>
        ))}

      {/* 画像 */}
      <div className="ml-[50px]">
        <ImageGrid images={view.images} imageLinks={post.imageLinks} alt={a.displayName} onImageClick={setLightboxIndex} />
      </div>

      {/* いいね・リプライ */}
      <div className="mt-2 ml-[50px] flex items-center gap-5">
        <button
          type="button"
          onClick={() => onToggleLike(post)}
          disabled={likePending}
          aria-pressed={liked}
          aria-label={liked ? 'いいねを解除' : 'いいね'}
          className={`inline-flex items-center gap-1.5 text-sm transition-colors disabled:opacity-50 ${
            liked ? 'text-rose-500' : 'text-[color:var(--x-text-muted)] hover:text-rose-400'
          }`}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill={liked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          </svg>
          <span className="tabular-nums font-medium">{likeCount}</span>
        </button>

        {/* リプライ数。一覧ではタップで投稿詳細へ。詳細ページ内では静的表示（深い返信導線を作らない）。
            ★ 第1634便: コメント（リプライ）をオフにした投稿はコメントマークを出さない */}
        {view.repliesDisabled ? null : showReplyLink ? (
          <Link
            href={`/x/post/${post.id}`}
            className="inline-flex items-center gap-1.5 text-sm text-[color:var(--x-text-muted)] hover:text-indigo-500 transition-colors"
            aria-label="リプライを見る"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
            </svg>
            <span className="tabular-nums font-medium">{post.replyCount}</span>
          </Link>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-sm text-[color:var(--x-text-muted)]" aria-label="リプライ数">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
            </svg>
            <span className="tabular-nums font-medium">{post.replyCount}</span>
          </span>
        )}

        {/* リポスト。onToggleRepost が渡っていれば常に表示（件数も）。いいねと同じ作法。
            リポスト済み=緑(#10B981=emerald-500)・未=グレー。件数は常に数字表示（いいねに一致）。
            自分の投稿（isOwn）は「表示・無効」：グレー固定・トグルホバー無し・押しても無反応（トーストも出さない）。
            件数（何人がリポストしたか）は自分の投稿でも表示する。self ガードは server action 側にも残す。 */}
        {onToggleRepost && (
          <button
            type="button"
            onClick={isOwn ? undefined : () => onToggleRepost(post)}
            disabled={isOwn || repostPending}
            aria-pressed={!isOwn && reposted}
            aria-label={isOwn ? 'リポスト数' : reposted ? 'リポストを解除' : 'リポスト'}
            className={`inline-flex items-center gap-1.5 text-sm transition-colors ${
              isOwn
                ? 'text-[color:var(--x-text-muted)] cursor-default disabled:opacity-100'
                : `disabled:opacity-50 ${reposted ? 'text-emerald-500' : 'text-[color:var(--x-text-muted)] hover:text-emerald-500'}`
            }`}
          >
            <RepostIcon size={18} />
            <span className="tabular-nums font-medium">{repostCount}</span>
          </button>
        )}

        {/* 保存（ブックマーク）。onToggleSave が渡されたときだけ表示。保存済み=amber塗り・未保存=枠線。
            右端に寄せる（ml-auto）。カードの他タップ（詳細遷移）と競合しないよう stopPropagation。 */}
        {onToggleSave && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave(post);
            }}
            disabled={savePending}
            aria-pressed={!!saved}
            aria-label={saved ? '保存を解除' : '保存する'}
            className={`ml-auto inline-flex items-center text-sm transition-colors disabled:opacity-50 ${
              saved ? 'text-amber-500' : 'text-[color:var(--x-text-muted)] hover:text-amber-500'
            }`}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
            </svg>
          </button>
        )}
      </div>

      {/* 投稿画像の全画面拡大ライトボックス（複数枚は左右ナビ） */}
      {lightboxIndex !== null && (
        <XImageLightbox
          images={view.images}
          startIndex={lightboxIndex}
          alt={a.displayName}
          onClose={() => setLightboxIndex(null)}
        />
      )}

      {/* 編集モーダル（自分の投稿のみ・XComposer を編集モードで再利用） */}
      {editing && me && (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm"
          onClick={() => setEditing(false)}
        >
          <div
            className="relative w-full max-w-lg rounded-3xl bg-[color:var(--x-surface)] shadow-2xl border border-[color:var(--x-border)] p-5 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <button
              type="button"
              onClick={() => setEditing(false)}
              aria-label="閉じる"
              className="absolute top-3 right-3 w-8 h-8 rounded-full text-[color:var(--x-text-muted)] hover:bg-[color:var(--x-inset)] flex items-center justify-center"
            >
              ✕
            </button>
            <h2 className="text-sm font-black text-[color:var(--x-text-primary)] mb-1">投稿を編集</h2>
            <XComposer
              me={me}
              editPost={view}
              myAffiliatedShop={a.affiliatedShop}
              onPosted={(updated) => {
                setOverride({
                  body: updated.body,
                  images: updated.images,
                  linkUrl: updated.linkUrl,
                  repliesDisabled: updated.repliesDisabled,
                  editedAt: updated.editedAt,
                });
                setEditing(false);
              }}
            />
          </div>
        </div>
      )}
    </article>
  );
}

// ドロップダウンの1行ボタン（X風：左アイコン＋ラベル。danger=赤 / muted=グレー / 通常=本文色）。
function MenuRow({
  icon,
  label,
  onClick,
  danger = false,
  muted = false,
  disabled = false,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
  muted?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      disabled={disabled}
      className={`w-full flex items-center gap-3 text-left px-4 py-2.5 text-sm font-bold transition-colors disabled:opacity-40 ${
        danger
          ? 'text-rose-500 hover:bg-rose-50'
          : muted
            ? 'text-[color:var(--x-text-muted)] hover:bg-[color:var(--x-surface-hover)]'
            : 'text-[color:var(--x-text-primary)] hover:bg-[color:var(--x-surface-hover)]'
      }`}
    >
      <span className="flex-shrink-0">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}
