// オーナー/管理者の保存成功後に呼び、ISR キャッシュを即時更新するヘルパー群。
// ログイン cookie は同一オリジンの fetch で自動同送されるため、トークンの受け渡しは不要。
// 失敗（ネットワーク/権限等）は握りつぶし、ユーザー操作は止めない。

type RevalidateBody = { diaryDetail?: boolean; salonId?: number | string; therapistId?: number | string; top?: boolean; area?: string; areasAll?: boolean; ranking?: boolean; pageHeroes?: boolean; adBanners?: boolean; salonsList?: boolean };

// 週間ランキングページ（/ranking）だけを無効化する（下駄設定の保存後などに使う）。
export async function revalidateRanking(): Promise<void> {
  await postRevalidate({ ranking: true, top: false });
}

// ページ別ヒーロー画像の対象5ページを無効化する（ヒーロー設定の保存後に使う）。
export async function revalidatePageHeroes(): Promise<void> {
  await postRevalidate({ pageHeroes: true, top: false });
}

// 細い広告バナー（ad_banners）の差し込み先ページを無効化する（バナー設定の保存後に使う）。
export async function revalidateAdBanners(): Promise<void> {
  await postRevalidate({ adBanners: true, top: false });
}

async function postRevalidate(body?: RevalidateBody): Promise<void> {
  try {
    await fetch("/api/revalidate", {
      method: "POST",
      ...(body
        ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
        : {}),
    });
  } catch (e) {
    // 失敗してもユーザー操作は継続。ログのみ。
    console.warn("[revalidate] failed:", e);
  }
}

// 掲載店舗一覧（/salons）だけを無効化する（テキスト掲載の保存後に使う・第915便）。
export async function revalidateSalonsList(): Promise<void> {
  await postRevalidate({ salonsList: true, top: false });
}

// トップ(/)のみを無効化（従来どおり）。
export async function revalidateTop(): Promise<void> {
  await postRevalidate();
}

// 掲載/出張フラグの変更後に、トップ(/)と全 /area ページ（出張含む）をまとめて無効化する。
export async function revalidateTopAndAreas(): Promise<void> {
  await postRevalidate({ top: true, areasAll: true });
}

// ピックアップ編集後に、対象セットのページだけを無効化する。
// area === null … トップ(/)、それ以外 … /area/<slug>（トップは無効化しない）。
export async function revalidateFeaturedArea(area: string | null): Promise<void> {
  if (area === null) {
    await revalidateTop();
    return;
  }
  await postRevalidate({ area, top: false });
}

// 指定サロンの詳細ページ配下（本体＋サブページ）を無効化する。
// サロン情報はトップ・エリアページのカード表示にも影響するため、既定でトップ(/)と
// 全エリアページ(/area/[slug])も無効化する（API 側は areasAll 対応済み）。
export async function revalidateSalon(
  salonId: number | string,
  // ★ 第2213便: diary=true で、写メ日記の詳細（/diary/[diary_id]・保存24時間）も無効にする。
  //   日記の編集・削除、店舗の非表示の切り替えのときだけ付ける（ふだんの保存では付けない＝24時間の保存を生かす）。
  opts?: { top?: boolean; diary?: boolean },
): Promise<void> {
  const top = opts?.top ?? true;
  await postRevalidate({ salonId, top, areasAll: top, ...(opts?.diary ? { diaryDetail: true } : {}) });
}

// 指定セラピストの公開ページ配下（本体＋/diary・/reviews）を無効化する。
// 出勤保存後の即時反映用。トップは別途 revalidateSalon が担うため既定では無効化しない（top: false）。
export async function revalidateTherapist(
  therapistId: number | string,
): Promise<void> {
  await postRevalidate({ therapistId, top: false });
}
