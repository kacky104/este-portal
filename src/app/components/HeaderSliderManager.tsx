'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/app/lib/supabase/client';
import { revalidateTop } from '@/app/lib/revalidateTop';
import { STORAGE_CACHE_CONTROL } from '@/app/lib/storage';
import { MAX_HEADER_SLIDER_IMAGES } from '@/app/lib/headerSlider';
import { AdminHelp } from '@/app/components/AdminHelp';

type SliderImage = {
  id: string;
  image_url: string;
  /** SP用画像URL。null なら PC 用画像がスマホでも表示される（フォールバック）。 */
  image_url_sp: string | null;
  display_order: number;
};

/** header-slider バケット内の公開URLから storage パス（ファイル名）を取り出す。無効なら null。 */
function storagePathFromUrl(url: string): string | null {
  try {
    const parts = new URL(url).pathname.split('/header-slider/');
    return parts[1] || null;
  } catch {
    return null;
  }
}

export default function HeaderSliderManager() {
  const supabase = createClient();
  const [images, setImages] = useState<SliderImage[]>([]);
  const [uploading, setUploading] = useState(false);
  const [loading, setLoading] = useState(true);
  // SP用アップロード中のスライドID（カード単位でボタンを無効化するため）。
  const [spBusyId, setSpBusyId] = useState<string | null>(null);

  const fetchImages = useCallback(async () => {
    const { data, error } = await supabase
      .from('header_slider_images')
      .select('*')
      .order('display_order', { ascending: true });

    if (!error && data) setImages(data);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    fetchImages();
  }, [fetchImages]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // ★ 上限チェック（2026-08-20 第25便）。ボタン側でも出さないようにしているが、
    //   別タブで同時に追加した・読み込み直後に押した等の取りこぼしをここで止める。
    //   先にストレージへ上げてしまうと、DB登録だけ弾かれて【孤児ファイルが残る】ので
    //   必ずアップロードより前に判定すること。
    if (images.length >= MAX_HEADER_SLIDER_IMAGES) {
      alert(`ヒーロー画像は最大${MAX_HEADER_SLIDER_IMAGES}枚までです。追加するには、どれかを削除してください。`);
      e.target.value = '';
      return;
    }

    setUploading(true);

    const ext = file.name.split('.').pop();
    const fileName = `${Date.now()}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('header-slider')
      .upload(fileName, file, { cacheControl: STORAGE_CACHE_CONTROL });

    if (uploadError) {
      alert('アップロードに失敗しました: ' + uploadError.message);
      setUploading(false);
      return;
    }

    const { data: urlData } = supabase.storage
      .from('header-slider')
      .getPublicUrl(fileName);

    const nextOrder = images.length > 0
      ? Math.max(...images.map((img) => img.display_order)) + 1
      : 0;

    const { error: insertError } = await supabase
      .from('header_slider_images')
      .insert({
        image_url: urlData.publicUrl,
        display_order: nextOrder,
      });

    if (insertError) {
      alert('登録に失敗しました: ' + insertError.message);
    } else {
      revalidateTop(); // 成功時：トップのISRを即時更新
      await fetchImages();
    }

    setUploading(false);
    e.target.value = '';
  };

  const handleDelete = async (image: SliderImage) => {
    if (!confirm('この画像を削除しますか?')) return;

    // ストレージから PC 用・SP 用ファイルをそれぞれ独立して削除。
    const pcPath = storagePathFromUrl(image.image_url);
    const spPath = image.image_url_sp ? storagePathFromUrl(image.image_url_sp) : null;
    const paths = [pcPath, spPath].filter((p): p is string => Boolean(p));
    if (paths.length > 0) {
      const { error: storageError } = await supabase.storage
        .from('header-slider')
        .remove(paths);
      if (storageError) {
        console.error('Storage delete error:', storageError);
      }
    }

    // DBレコードを削除（count: 'exact' でサイレント失敗を検出）
    const { error, count } = await supabase
      .from('header_slider_images')
      .delete({ count: 'exact' })
      .eq('id', image.id);

    if (error) {
      alert('削除に失敗しました: ' + error.message);
    } else if (count === 0) {
      alert('削除できませんでした。権限が不足している可能性があります。\nSupabaseのRLSポリシーを確認してください。');
    } else {
      revalidateTop();
      await fetchImages();
    }
  };

  // SP 用画像をアップロード（対象スライドの image_url_sp のみ更新）。
  const handleUploadSp = async (image: SliderImage, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSpBusyId(image.id);

    const ext = file.name.split('.').pop();
    // PC 用（{timestamp}.{ext}）と衝突しないよう _sp サフィックスで分離。
    const fileName = `${Date.now()}_sp.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from('header-slider')
      .upload(fileName, file, { cacheControl: STORAGE_CACHE_CONTROL });

    if (uploadError) {
      alert('SP用画像のアップロードに失敗しました: ' + uploadError.message);
      setSpBusyId(null);
      e.target.value = '';
      return;
    }

    const { data: urlData } = supabase.storage
      .from('header-slider')
      .getPublicUrl(fileName);

    // image_url_sp のみ更新（image_url には触れない＝undefinedオーバーライドガード）。
    const { error: updateError, count } = await supabase
      .from('header_slider_images')
      .update({ image_url_sp: urlData.publicUrl }, { count: 'exact' })
      .eq('id', image.id);

    if (updateError || count === 0) {
      alert('SP用画像の登録に失敗しました: ' + (updateError?.message ?? '権限不足の可能性があります'));
    } else {
      // 差し替え時は旧SPファイルを独立して削除（PC用は消さない）。
      const oldSpPath = image.image_url_sp ? storagePathFromUrl(image.image_url_sp) : null;
      if (oldSpPath) {
        await supabase.storage.from('header-slider').remove([oldSpPath]);
      }
      revalidateTop();
      await fetchImages();
    }

    setSpBusyId(null);
    e.target.value = '';
  };

  // SP 用画像だけを外して PC 用フォールバックに戻す（image_url_sp を null 化）。
  const handleRemoveSp = async (image: SliderImage) => {
    if (!image.image_url_sp) return;
    if (!confirm('SP用画像を削除して、スマホでもPC用画像を表示しますか?')) return;

    setSpBusyId(image.id);

    const { error: updateError, count } = await supabase
      .from('header_slider_images')
      .update({ image_url_sp: null }, { count: 'exact' })
      .eq('id', image.id);

    if (updateError || count === 0) {
      alert('SP用画像の削除に失敗しました: ' + (updateError?.message ?? '権限不足の可能性があります'));
    } else {
      // DB更新成功後にSPファイルのみ物理削除（PC用は残す）。
      const spPath = storagePathFromUrl(image.image_url_sp);
      if (spPath) {
        await supabase.storage.from('header-slider').remove([spPath]);
      }
      revalidateTop();
      await fetchImages();
    }

    setSpBusyId(null);
  };

  const handleMove = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= images.length) return;

    const current = images[index];
    const target = images[targetIndex];

    await supabase
      .from('header_slider_images')
      .update({ display_order: target.display_order })
      .eq('id', current.id);

    await supabase
      .from('header_slider_images')
      .update({ display_order: current.display_order })
      .eq('id', target.id);

    revalidateTop();
    await fetchImages();
  };

  if (loading) return <p className="text-xs text-slate-400 text-center py-6">読み込み中...</p>;

  // ★ 第2125便（カッキーさん）: ほかの設定と同じ見た目（白いカード・ピンクの丸ボタン）に。説明は要点＋くわしく
  const small = 'text-[11px] font-bold px-3 py-1 rounded-lg border transition-colors disabled:opacity-40';
  return (
    <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6 space-y-4">
      <AdminHelp
        lead={<>トップの最上部に出す画像です（登録中 {images.length} / {MAX_HEADER_SLIDER_IMAGES} 枚・2枚以上でスライダー）。<br />推奨サイズ：PC 1600×620（横長 約2.6:1）／スマホ（任意）1086×815（4:3）</>}
        items={[
          'JPEG / PNG / WebP、5MBまで。',
          'PC は高さ固定で切り抜いて出すため、縦長・正方形に近い画像は上下が切れます。推奨に近い横長の画像にしてください。',
          'スマホ用を入れるとスマホではそちらが出ます。未設定ならスマホでも PC 用を出します。',
          '上限に達したら、どれかを削除してから追加してください。',
        ]}
      />
      {/* 追加ボタン。★ label + input[type=file] は disabled が効かないので、上限時は label 自体を出さない（第25便） */}
      {images.length < MAX_HEADER_SLIDER_IMAGES ? (
        <label className="inline-flex items-center px-5 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-fuchsia-500 text-white font-bold text-xs shadow-sm cursor-pointer hover:opacity-90 transition-opacity">
          {uploading ? 'アップロード中...' : '＋ PC用画像を追加'}
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleUpload} disabled={uploading} className="hidden" />
        </label>
      ) : (
        <span className="inline-flex items-center px-5 py-2.5 rounded-xl bg-slate-100 text-slate-400 font-bold text-xs cursor-not-allowed">
          上限（{MAX_HEADER_SLIDER_IMAGES}枚）に達しています
        </span>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {images.map((img, index) => (
          <div key={img.id} className="rounded-2xl border border-slate-100 bg-slate-50/40 p-3 space-y-2">
            <div>
              <p className="text-[10px] font-bold text-slate-400 mb-0.5">PC用</p>
              {/* eslint-disable-next-line @next/next/no-img-element -- ★ 第1074便: 管理画面のプレビュー（最適化は不要） */}
              <img src={img.image_url} alt="" className="w-full h-24 object-cover rounded-lg" />
            </div>
            <div className="border-t border-slate-100 pt-2">
              <p className="text-[10px] font-bold text-slate-400 mb-0.5">スマホ用（任意）</p>
              {img.image_url_sp ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element -- ★ 第1074便: 管理画面のプレビュー（最適化は不要） */}
                  <img src={img.image_url_sp} alt="" className="w-full h-24 object-cover rounded-lg" />
                </>
              ) : (
                <div className="w-full h-24 flex items-center justify-center rounded-lg bg-white border border-dashed border-slate-200 text-[11px] text-slate-400 text-center px-1">
                  未設定（PC用を表示）
                </div>
              )}
              <div className="flex items-center gap-3 mt-1">
                <label className="text-[11px] font-semibold text-pink-600 hover:underline cursor-pointer">
                  {spBusyId === img.id ? '処理中...' : img.image_url_sp ? 'スマホ用を差し替え' : 'スマホ用を設定'}
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => handleUploadSp(img, e)} disabled={spBusyId === img.id} className="hidden" />
                </label>
                {img.image_url_sp && (
                  <button onClick={() => handleRemoveSp(img)} disabled={spBusyId === img.id} className="text-[11px] font-semibold text-rose-500 hover:underline disabled:opacity-30">
                    スマホ用を削除
                  </button>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1 border-t border-slate-100 pt-2">
              <button onClick={() => handleMove(index, 'up')} disabled={index === 0} className="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 text-xs hover:bg-slate-100 disabled:opacity-30" aria-label="上へ">↑</button>
              <button onClick={() => handleMove(index, 'down')} disabled={index === images.length - 1} className="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 text-xs hover:bg-slate-100 disabled:opacity-30" aria-label="下へ">↓</button>
              <button onClick={() => handleDelete(img)} className={`ml-auto ${small} border-rose-200 text-rose-500 hover:bg-rose-50`}>削除</button>
            </div>
          </div>
        ))}
      </div>

      {images.length === 0 && <p className="text-xs text-slate-400 text-center py-6">まだ画像が登録されていません。</p>}
    </div>
  );
}