'use client';

import { useEffect, useState, useCallback } from 'react';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { createClient } from '@/app/lib/supabase/client';
import { revalidateSalon } from '@/app/lib/revalidateTop';
import { STORAGE_CACHE_CONTROL } from '@/app/lib/storage';
// ★ 取り込んだ日記の印（第98便）。★ 文言は媒体連携の画面と同じ関数から出す（手で書かない）
import { listImportedDiaries } from '@/app/actions/diaryImports';
import { importedDiaryLabel, importedDiaryDeleteConfirm, importedDiaryEditNote } from '@/lib/mediaOverview';
import { providerLabel } from '@/lib/mediaAudit';
import { deleteDiaryCrossposts } from '@/app/actions/diaryCrosspost';

const supabase = createClient();
// ★ 第1152便（カッキーさん）: 10 → 11 文字（セラピスト側 CastDiary と同じ値）
const TITLE_MAX = 11;
const PAGE_SIZE = 30; // 1ページあたりの投稿数（DBから range で30件だけ取得）

type MyDiaryPost = {
  id: string;            // diary_posts.id（UUID/bigint いずれも文字列で扱う）
  images: string[];
  title: string | null;
  content: string | null;
  createdAt: string;
  therapistId: string;
  therapistName: string;
};

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).format(d);
}

// diary-images の公開URLからバケット内パスを取り出す
function storagePathFromUrl(url: string): string | null {
  const marker = '/diary-images/';
  const i = url.indexOf(marker);
  return i === -1 ? null : url.slice(i + marker.length);
}

function validateImageFile(file: File): string | null {
  if (file.size > 5 * 1024 * 1024) return '5MB以下の画像を選択してください';
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return 'JPEG・PNG・WebPのみ対応しています';
  return null;
}

export function MyDiaryList({
  salonId,
  reloadSignal,
  onToast,
}: {
  salonId: number;
  reloadSignal: number;
  onToast: (msg: string) => void;
}) {
  const [posts, setPosts] = useState<MyDiaryPost[]>([]);
  // ★ diary_posts.id → 媒体。★ 取り込んだ日記だけが入る（第98便）
  const [importedOf, setImportedOf] = useState<Record<string, string>>({});
  const [total, setTotal] = useState(0); // 総件数（COUNT専用クエリで取得）

  // 編集中の状態
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTherapistId, setEditTherapistId] = useState<string>('');
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editImage, setEditImage] = useState<string | null>(null);
  const [editUploading, setEditUploading] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ── ページネーション（?page= とURL同期。口コミの ApprovedReviewsPaginated と同じ操作感） ──
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  // ?page= を読み、数値でなければ 1。総ページ数によるクランプは loadPosts 側で行う。
  const rawPage = Number(searchParams.get('page'));
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // ページ移動：1ページ目は素のパス、それ以外は ?page=n。先頭へは飛ばさない（scroll:false）。
  const goTo = useCallback((n: number, pages: number) => {
    const target = Math.min(Math.max(1, n), pages);
    router.replace(target === 1 ? pathname : `${pathname}?page=${target}`, { scroll: false });
  }, [router, pathname]);

  const loadPosts = useCallback(async () => {
    // 総件数を COUNT 専用クエリで取得（head:true で行は取らずカウントのみ）
    const { count } = await supabase
      .from('diary_posts')
      .select('id', { count: 'exact', head: true })
      .eq('salon_id', salonId);
    const totalCount = count ?? 0;
    setTotal(totalCount);

    // 現在ページが総ページ数を超えていたら最終ページに丸めてURLを差し替え（削除で空ページに残らない）
    const pages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    if (page > pages) { goTo(pages, pages); return; } // URL変更→再フェッチで正しいページを表示

    // 該当ページの50件だけを range で取得
    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const { data } = await supabase
      .from('diary_posts')
      .select('id, images, title, content, created_at, therapist_id, therapists(name)')
      .eq('salon_id', salonId)
      .order('created_at', { ascending: false })
      .range(from, to);

    setPosts(
      ((data ?? []) as unknown as Array<{
        id: string | number; images: string[] | null; title: string | null; content: string | null;
        created_at: string; therapist_id: string | number;
        therapists: { name: string | null } | { name: string | null }[] | null;
      }>).map((r) => {
        const t = Array.isArray(r.therapists) ? r.therapists[0] : r.therapists;
        return {
          id: String(r.id),
          images: r.images ?? [],
          title: r.title ?? null,
          content: r.content ?? null,
          createdAt: r.created_at,
          therapistId: String(r.therapist_id),
          therapistName: t?.name ?? '',
        };
      })
    );
  }, [salonId, page, goTo]);

  useEffect(() => { loadPosts(); }, [loadPosts, reloadSignal]);

  // ★★ 「どれが取り込んだ日記か」を別口で引く（salon_diary_imports は画面から直接読めない）。
  //   ★ 引けなくても日記の一覧は出す。★ 印が出ないだけ（ここで一覧を止めない）。
  useEffect(() => {
    let alive = true;
    const ids = posts.map((p) => p.id);
    // ★ 0件のときは呼ばない。★ 印の持ち回しは残るが、出す相手が居ないので害はない
    if (ids.length === 0) return;
    listImportedDiaries({ diaryPostIds: ids })
      .then((r) => { if (alive && r.ok && r.data) setImportedOf(r.data); })
      .catch(() => { /* ★ 印が出ないだけ。黙って進む */ });
    return () => { alive = false; };
  }, [posts]);

  const startEdit = (post: MyDiaryPost) => {
    setEditingId(post.id);
    setEditTherapistId(post.therapistId);
    setEditTitle(post.title ?? '');
    setEditBody(post.content ?? '');
    setEditImage(post.images[0] ?? null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditTitle('');
    setEditBody('');
    setEditImage(null);
  };

  const handleEditImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const err = validateImageFile(file);
    if (err) { onToast(err); return; }
    setEditUploading(true);
    const ext = file.name.split('.').pop() ?? 'jpg';
    const path = `${editTherapistId}/${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('diary-images').upload(path, file, { cacheControl: STORAGE_CACHE_CONTROL });
    if (error) {
      onToast(`アップロードに失敗しました: ${error.message}`);
      setEditUploading(false); e.target.value = ''; return;
    }
    const { data: { publicUrl } } = supabase.storage.from('diary-images').getPublicUrl(path);
    setEditImage(publicUrl);
    setEditUploading(false); e.target.value = '';
  };

  const handleSave = async (id: string) => {
    setSavingId(id);
    // .select() で実際に更新された行を取得。RLSでブロックされると0行が返る。
    const { data: updated, error } = await supabase
      .from('diary_posts')
      .update({
        title: editTitle.trim() || null,
        content: editBody.trim() || null,
        images: editImage ? [editImage] : [],
      })
      .eq('id', id)
      .select('id');
    setSavingId(null);
    if (error) { onToast(`保存に失敗しました: ${error.message}`); return; }
    if (!updated || updated.length === 0) {
      onToast('保存できませんでした（権限エラーの可能性があります）');
      return;
    }
    cancelEdit();
    revalidateSalon(salonId, { top: false, diary: true }); // 写メ日記はサロン詳細のみ（トップには出ない）★ 第2213便: 日記の詳細（保存24時間）も
    onToast('日記を更新しました');
    loadPosts();
  };

  const handleDelete = async (post: MyDiaryPost) => {
    // ★★★ 取り込んだ日記は、消したら【次の反映でも戻ってこない】（§369）。
    //   ★ 「また入ってくるだろう」と思って消す人が必ず出る。★ 先に言う。
    const site = importedOf[post.id];
    const ok = site
      ? window.confirm(importedDiaryDeleteConfirm(providerLabel(site)))
      : window.confirm('この投稿を削除しますか？\nfukuX にも同時投稿していた場合は、そちらも消えます。\nこの操作は取り消せません。');
    if (!ok) return;
    setDeletingId(post.id);

    // ★ 第1760便: 同時投稿した fukuX の投稿も先に消す（日記の行が要るので日記より先・失敗しても日記は消す）
    try {
      const x = await deleteDiaryCrossposts(post.id);
      if (!x.ok) console.error('fukuX の同時投稿を消せなかった:', x.error);
    } catch (e) {
      console.error('fukuX の同時投稿の削除でエラー:', e);
    }

    // 先にDB削除
    const { error } = await supabase.from('diary_posts').delete().eq('id', post.id);
    if (error) {
      setDeletingId(null);
      onToast(`削除に失敗しました: ${error.message}`);
      return;
    }
    // ストレージ画像も削除（失敗しても投稿削除は成立済み）
    const paths = post.images.map(storagePathFromUrl).filter((p): p is string => !!p);
    if (paths.length > 0) await supabase.storage.from('diary-images').remove(paths);

    setDeletingId(null);
    revalidateSalon(salonId, { top: false, diary: true }); // 写メ日記はサロン詳細のみ（トップには出ない）★ 第2213便: 日記の詳細（保存24時間）も
    onToast('投稿を削除しました');
    loadPosts(); // 再フェッチで件数・ページを更新（最終ページの最後の1件を消したら前ページへ丸める）
  };

  const btnClass =
    'px-4 py-2 rounded-none border border-pink-300 text-pink-600 text-sm font-bold hover:bg-pink-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors';

  return (
    <div className="border-t border-slate-100 pt-4 space-y-3">
      <p className="text-[11px] font-bold text-slate-400">投稿済み日記（{total}件）</p>

      {total === 0 ? (
        <p className="text-xs text-slate-400 text-center py-6">まだ投稿がありません</p>
      ) : (
        posts.map((post) => (
          <div key={post.id} className="border border-slate-100 rounded-none p-3">
            {editingId === post.id ? (
              /* ── 編集フォーム（インライン） ── */
              <div className="space-y-3">
                <p className="text-[11px] font-bold text-pink-500">編集中：{post.therapistName}</p>
                {/* ★ 編集は一方通行（§6-3）。★ 直したのに向こうが変わらない、と言われる前に言う */}
                {importedOf[post.id] && (
                  <p className="text-[11px] font-bold text-sky-700 bg-sky-50 border border-sky-200 rounded-none px-2 py-1">
                    {importedDiaryEditNote(providerLabel(importedOf[post.id]))}
                  </p>
                )}

                {/* 画像 */}
                <div>
                  {editImage ? (
                    <div className="relative w-28 h-28 rounded-none overflow-hidden border border-pink-100 bg-slate-50">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={editImage} alt="" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setEditImage(null)}
                        aria-label="画像を削除"
                        className="absolute top-1 right-1 w-6 h-6 rounded-none bg-black/55 text-white text-xs flex items-center justify-center hover:bg-black/75"
                      >×</button>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center justify-center w-28 h-28 rounded-none border-2 border-dashed border-pink-200 bg-pink-50/40 text-pink-400 cursor-pointer hover:bg-pink-50 transition-colors">
                      {editUploading ? (
                        <span className="text-[10px] font-bold">アップ中...</span>
                      ) : (
                        <>
                          <span className="text-2xl leading-none">＋</span>
                          <span className="text-[10px] font-bold mt-0.5">画像を追加</span>
                        </>
                      )}
                      <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleEditImageUpload} disabled={editUploading} className="hidden" />
                    </label>
                  )}
                </div>

                {/* タイトル */}
                <div>
                  <input
                    className="w-full px-3 py-2 rounded-none border border-slate-200 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200 placeholder:text-slate-300"
                    placeholder="タイトルを入力"
                    maxLength={TITLE_MAX}
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                  />
                  <p className="text-[10px] text-slate-400 text-right mt-0.5">{editTitle.length} / {TITLE_MAX}</p>
                </div>

                {/* 本文 */}
                <textarea
                  rows={4}
                  className="w-full px-3 py-2 rounded-none border border-slate-200 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200 resize-none placeholder:text-slate-300"
                  placeholder="本文を入力"
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                />

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={cancelEdit}
                    className="px-4 py-2 rounded-none border border-slate-200 text-slate-500 text-xs font-bold hover:border-pink-300 hover:text-pink-500 transition-colors"
                  >
                    キャンセル
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSave(post.id)}
                    disabled={savingId === post.id || editUploading}
                    className="px-5 py-2 rounded-none text-white font-bold text-xs shadow-sm disabled:opacity-50"
                    style={{ background: 'linear-gradient(to right, #ec4899, #f97316)' }}
                  >
                    {savingId === post.id ? '保存中...' : '保存'}
                  </button>
                </div>
              </div>
            ) : (
              /* ── 表示カード ── */
              <div className="flex gap-3">
                <div className="w-16 h-16 rounded-none overflow-hidden bg-slate-100 flex-shrink-0">
                  {post.images[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={post.images[0]} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-300 text-lg font-bold">
                      {post.therapistName.charAt(0)}
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p className="text-[11px] font-bold text-pink-600 truncate">{post.therapistName}</p>
                    {/* ★ 取り込んだ日記の印（第98便）。★ 店舗様が「自分で書いたもの」と区別できるように */}
                    {importedOf[post.id] && (
                      <span className="flex-shrink-0 px-1.5 py-0.5 rounded-none bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold">
                        {importedDiaryLabel(providerLabel(importedOf[post.id]))}
                      </span>
                    )}
                  </div>
                  {post.title && <p className="text-sm font-bold text-slate-800 truncate">{post.title}</p>}
                  <p className="text-[10px] text-slate-400 mt-0.5">📅 {formatDateTime(post.createdAt)}</p>
                </div>
                <div className="flex flex-col gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => startEdit(post)}
                    className="px-3 py-1 rounded-none border border-pink-300 text-pink-600 text-[11px] font-bold hover:bg-pink-50 transition-colors"
                  >
                    編集
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(post)}
                    disabled={deletingId === post.id}
                    className="px-3 py-1 rounded-none border border-rose-200 text-rose-500 text-[11px] font-bold bg-rose-50 hover:bg-rose-100 transition-colors disabled:opacity-50"
                  >
                    {deletingId === post.id ? '削除中...' : '削除'}
                  </button>
                </div>
              </div>
            )}
          </div>
        ))
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-4 pt-2">
          <button type="button" onClick={() => goTo(page - 1, totalPages)} disabled={page <= 1} className={btnClass}>
            ← 前へ
          </button>
          <span className="text-sm font-bold text-slate-500 tabular-nums">
            {page} / {totalPages}
          </span>
          <button type="button" onClick={() => goTo(page + 1, totalPages)} disabled={page >= totalPages} className={btnClass}>
            次へ →
          </button>
        </div>
      )}
    </div>
  );
}
