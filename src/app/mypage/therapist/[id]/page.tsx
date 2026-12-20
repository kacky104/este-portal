'use client';

import { useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { loadOwnerTherapistForEdit, createOwnerTherapistPhotoUploadUrl, updateOwnerTherapist } from '@/app/actions/ownerTherapist'; // ★ 第988便
import { putToSignedUrl } from '@/app/lib/signedUpload';
import { toTherapistPhoto, THERAPIST_PHOTO_FORMAT_ERROR } from '@/app/lib/compressImage'; // ★ 第2099便: jpg / png にしてから送る（第999便の WebP は駅ちか等へ送れなかった）
import { revalidateSalon, revalidateTherapist } from '@/app/lib/revalidateTop';
import {
  BADGE_CATEGORY_ORDER,
  BADGE_CATEGORY_LABELS,
  BADGE_CATEGORY_COLORS,
  BADGES_BY_CATEGORY,
  MAX_BADGES,
  sanitizeBadges,
} from '@/lib/therapistBadges';
import { MypageStaffBar, STAFF_ENTRY_OVER, clearStaffSalon, readStaffSalon } from '../../MypageStaffBar'; // ★ 第2145便
import { cleanupTherapistPhotos, setTherapistActive } from '@/app/actions/therapistAdmin';
import { conecfLockMessage } from '@/lib/conecfLock';
import { generateTherapistCopy, getTherapistCopyQuota, type QuotaState } from '@/app/actions/therapistCopy';
import { getOrCreateDiaryMailAddress } from '@/app/actions/diaryMail';
import { getDiaryForwards, saveDiaryForward } from '@/app/actions/diaryForward';
import { useToast } from '@/app/components/useToast';
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { therapistDirtyFields, therapistDirtyNote, therapistLeaveWarning } from '@/lib/therapistDirty';
// ★ 第879便: セラピストページ連携（コネックエフのセラピスト編集と同じ部品）
import { CastLinkField } from '@/app/conecf/girls/[id]/CastLinkField';


// ★★ この画面から「戻る」先（第228便・2026-09-09・カッキーさんの指示）。
//   ★ /mypage は ?tab= が無いと既定で「今すぐ」に倒れる（parseTabKey）。★ ここへ来たのはセラピスト一覧からなので、そこへ返す。
//   ★ 文字列は【この1か所】。★ 戻る導線は3つ（読み込み失敗・ヘッダーの矢印・下部の保存バー）あるので、散らさない。
const MYPAGE_BACK = '/mypage?tab=profile';


type BodyParts = { height: string; bust: string; cup: string; waist: string; hip: string };

function parseBodyType(raw: string | null): BodyParts {
  if (!raw) return { height: '', bust: '', cup: '', waist: '', hip: '' };
  const hMatch   = raw.match(/T(\d+)/);
  const bMatch   = raw.match(/B(\d+)\(([A-Za-z]+)\)/);
  const wMatch   = raw.match(/W(\d+)/);
  const hipMatch = raw.match(/H(\d+)/);
  return {
    height: hMatch?.[1]   ?? '',
    bust:   bMatch?.[1]   ?? '',
    cup:    bMatch?.[2]   ?? '',
    waist:  wMatch?.[1]   ?? '',
    hip:    hipMatch?.[1] ?? '',
  };
}

function buildBodyType(p: BodyParts): string {
  const parts: string[] = [];
  if (p.height) parts.push(`T${p.height}`);
  if (p.bust && p.cup) parts.push(`B${p.bust}(${p.cup.toUpperCase()})`);
  else if (p.bust) parts.push(`B${p.bust}`);
  if (p.waist) parts.push(`W${p.waist}`);
  if (p.hip)   parts.push(`H${p.hip}`);
  return parts.join(' ');
}

type Therapist = {
  id: string;
  salon_id: number;
  name: string | null;
  profile_image_url: string | null;
  profile_images: string[] | null;
  age: string | null;
  body_type: string | null;
  profile_text: string | null;
  catchphrase: string | null;
  feature_badges: string[] | null;
  // ★ 公開／非公開（第216便）。★ 保存先は第34便から在る is_active。★ 新しい列は作っていない。
  is_active: boolean | null;
};

const MAX_IMAGES = 5;

export default function TherapistEditPage() {
  const router = useRouter();
  const [staffSalonId, setStaffSalonId] = useState<number | null>(null);
  const params = useParams();
  const therapistId = params.id as string;

  const [therapist, setTherapist] = useState<Therapist | null>(null);
  const [form, setForm] = useState<Partial<Therapist>>({});
  const [images, setImages] = useState<string[]>([]);
  // 旧画像掃除用（2026-07-12）：DB保存済みの画像一覧と、このセッションでアップロードしたURLを控えておき、
  // 保存成功時に「最終的に使われなかった画像」を storage から掃除する（従来は差し替え・削除のたびに孤児が蓄積）。
  const [savedImages, setSavedImages] = useState<string[]>([]);
  const sessionUploadsRef = useRef<string[]>([]);
  const [bodyParts, setBodyParts] = useState<BodyParts>({ height: '', bust: '', cup: '', waist: '', hip: '' });
  const [badges, setBadges] = useState<string[]>([]);
  const [loadError, setLoadError] = useState('');
  // 写メ日記のメール投稿アドレス（2026-08-21 第27便）。ベンリー等の更新代行に登録する。
  // トークンは server action がオーナー検証のうえ発行・返却する（クライアントから直接は引けない）。
  const [diaryMailAddress, setDiaryMailAddress] = useState<string | null>(null);
  const [diaryMailError, setDiaryMailError] = useState('');
  // 写メ日記の転送先（第36便・第2弾）。フクエスで書いた日記を駅ちか／エスラブへ送る宛先。
  // ★ 上の diaryMailAddress とは【向きが逆】。あちらは受け取る側、こちらは送る側。
  // saved = いまDBに入っている値。address（入力中の値）と違えば【未保存】。
  // ★ 画面に保存ボタンが2種類あると「保存しましたと出たのに入っていない」が起きるため、
  //   未保存かどうかを常に判定できる形にしておく（第37便）。
  const [forwardRows, setForwardRows] = useState<Array<{ provider: string; slot: number; address: string; saved: string }>>([]);
  const [forwardLoaded, setForwardLoaded] = useState(false);
  const [forwardSaving, setForwardSaving] = useState<string | null>(null);
  // ★ 読み込みに失敗したら理由を出す。黙って「読み込み中...」のままにしない
  //   （第36便で実際にそうなり、原因が画面から分からなかった）。
  const [forwardError, setForwardError] = useState('');
  // 店舗の「写メ日記の正本」。'benry'=他媒体で書く（既定） / 'fukues'=フクエスで書く。
  // ★★★ これが二重投稿を防ぐ唯一の仕掛け（fukues にすると他媒体からの受信を止める）。
  const [saving, setSaving] = useState(false);
  // AI下書き（第30便）。生成中フラグと「写真をAIに渡すか」の選択。保存はせずフォームに入れるだけ。
  const [aiLoading, setAiLoading] = useState(false);
  const [aiUseImage, setAiUseImage] = useState(true);
  // 直前の内容（AI下書きを1回だけ元に戻せるようにする）。null なら戻せる状態にない。
  const [aiUndo, setAiUndo] = useState<{ catchphrase: string | null; profile_text: string | null } | null>(null);
  // 今月の残り回数（第30便）。読めなければ null のまま＝表示を出さない。
  const [aiQuota, setAiQuota] = useState<QuotaState | null>(null);
  // ★★ 公開／非公開の切替中（第216便）。★ 保存ボタンとは別の道（押した瞬間に効く）。
  const [activeSaving, setActiveSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getOrCreateDiaryMailAddress({ therapistId }).then((r) => {
      if (cancelled) return;
      if (r.ok) setDiaryMailAddress(r.address);
      else setDiaryMailError(r.error);
    });
    getDiaryForwards({ therapistId }).then((r) => {
      if (cancelled) return;
      if (!r.ok) { setForwardError(r.error); return; }
      const loaded = r.data.map((f) => ({ provider: f.provider, slot: f.slot, address: f.address, saved: f.address }));
      // 未登録の媒体には、そのまま入力できる空の1枠目を出しておく（初回登録を1クリック減らす）。
      for (const mp of ['ekichika', 'esulove']) {
        if (!loaded.some((x) => x.provider === mp)) loaded.push({ provider: mp, slot: 1, address: '', saved: '' });
      }
      setForwardRows(loaded);
      setForwardLoaded(true);
    }).catch((e) => { if (!cancelled) setForwardError(String(e)); });
    return () => { cancelled = true; };
  }, [therapistId]);
  const [uploadingSlot, setUploadingSlot] = useState<number | null>(null);
  // ★ 第398便: コネックエフを使う店か。★ true なら写真・年齢・サイズ・公開はここで変えない（保存にも含めない）
  const [conecfOn, setConecfOn] = useState(false);
  // トーストは共通フックで一元管理（タイマー直書きは連続表示・unmount後setStateのバグ源）。
  const { toast, showToast } = useToast();

  useEffect(() => {
    (async () => {
      // ★ 第988便: 読み込み（ログイン確認・自分の店のセラピストか）はサーバーで（スマホのアプリ内ブラウザ対策）
      let res: Awaited<ReturnType<typeof loadOwnerTherapistForEdit>>;
      try {
        res = await loadOwnerTherapistForEdit(therapistId);
      } catch {
        setLoadError('読み込めませんでした。電波のよい場所で、ページを開き直してください。');
        return;
      }
      if (!res.ok) {
        if (res.reason === 'login') {
          router.push('/owner/login?redirectTo=' + encodeURIComponent(window.location.pathname));
          return;
        }
        setLoadError(res.reason === 'forbidden' ? 'このセラピストを編集する権限がありません' : 'セラピストが見つかりません');
        return;
      }
      const tData = res.therapist as unknown as Therapist;
      setStaffSalonId(readStaffSalon() !== null ? Number(tData.salon_id) : null); // ★ 第2145便: 店舗様は null（帯は出ない）

      // ★ 第398便（コネックエフ 1c・案B）: 写真・年齢・サイズ・公開はコネックエフで編集する店
      setConecfOn(res.conecfOn);
      setTherapist(tData);
      setForm(tData);
      // 複数画像：profile_images を優先、無ければ既存の単一画像を1枚目として扱う（互換性）
      const initialImages =
        Array.isArray(tData.profile_images) && tData.profile_images.length > 0
          ? tData.profile_images.filter(Boolean)
          : tData.profile_image_url
            ? [tData.profile_image_url]
            : [];
      setImages(initialImages.slice(0, MAX_IMAGES));
      setSavedImages(initialImages.slice(0, MAX_IMAGES));
      setBodyParts(parseBodyType(tData.body_type));
      // 現在の特徴バッジをプリフィル（不正値除去・最大3つに正規化）
      setBadges(sanitizeBadges(tData.feature_badges));

      // AI下書きの今月の残り回数（第30便）。失敗しても画面は出す（表示を省くだけ）。
      const q = await getTherapistCopyQuota(Number(tData.salon_id));
      if (q.ok) setAiQuota(q.quota);
    })();
  }, [therapistId, router]);

  const updateBodyPart = (key: keyof BodyParts, value: string) => {
    setBodyParts(prev => {
      const updated = { ...prev, [key]: value };
      setForm(f => ({ ...f, body_type: buildBodyType(updated) }));
      return updated;
    });
  };

  // slot が画像数と同じ＝末尾への追加、それ未満＝そのスロットの差し替え
  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>, slot: number) => {
    const file = e.target.files?.[0];
    if (!file || !therapist) return;

    setUploadingSlot(slot);

    // ★★ 第2099便: 必ず jpg / png にしてから送る（★ 第999便の WebP は、駅ちか・エステ魂へ「jpg / png として寸法を読めない」で送れなかった）
    const photo = await toTherapistPhoto(file);
    if (!photo) {
      showToast(THERAPIST_PHOTO_FORMAT_ERROR);
      setUploadingSlot(null);
      e.target.value = '';
      return;
    }
    const c = { blob: photo.blob };
    const ext = photo.ext;
    // ★ 第988便: 置き場所はサーバーが作り、画像はそこへ直接送る（写メ日記と同じやり方）
    let prep: Awaited<ReturnType<typeof createOwnerTherapistPhotoUploadUrl>>;
    try { prep = await createOwnerTherapistPhotoUploadUrl(String(therapist.id), ext); } catch { prep = { ok: false, error: '通信できませんでした。電波のよい場所で、もう一度選んでください。' }; }
    const up = prep.ok ? await putToSignedUrl(prep.signedUrl, c.blob) : prep;
    if (!prep.ok || !up.ok) {
      showToast(!up.ok ? up.error : 'アップロードできませんでした。もう一度選んでください。');
      setUploadingSlot(null);
      e.target.value = '';
      return;
    }
    const urlData = { publicUrl: prep.publicUrl };

    sessionUploadsRef.current.push(urlData.publicUrl);
    setImages(prev => {
      const next = [...prev];
      if (slot < next.length) next[slot] = urlData.publicUrl; // 差し替え
      else next.push(urlData.publicUrl);                       // 追加
      return next.slice(0, MAX_IMAGES);
    });
    setUploadingSlot(null);
    e.target.value = '';
    showToast('画像をアップロードしました(保存ボタンを押して反映してください)');
  };

  const handleImageRemove = (slot: number) => {
    setImages(prev => prev.filter((_, i) => i !== slot));
  };

  // 特徴バッジの選択トグル（最大 MAX_BADGES。上限到達後は未選択を追加しない）。
  const toggleBadge = (label: string) => {
    setBadges(prev => {
      if (prev.includes(label)) return prev.filter(b => b !== label);
      if (prev.length >= MAX_BADGES) return prev;
      return [...prev, label];
    });
  };

  // AI下書き生成（第30便）。素材はサーバー側で引き直すので、ここでは未保存の編集内容は渡らない。
  // ★ 保存はしない。フォームに入れるだけなので、気に入らなければ「元に戻す」か保存せず離れればよい。
  const handleAiDraft = async () => {
    if (!therapist || aiLoading) return;
    setAiLoading(true);
    const before = {
      catchphrase: form.catchphrase ?? null,
      profile_text: form.profile_text ?? null,
    };
    const r = await generateTherapistCopy(therapist.salon_id, Number(therapistId), aiUseImage);
    setAiLoading(false);

    if (!r.ok) {
      if (r.quota) setAiQuota(r.quota);
      showToast(r.error);
      return;
    }

    setAiQuota(r.quota);
    setAiUndo(before);
    setForm((p) => ({
      ...p,
      catchphrase: r.catchphrase || p.catchphrase,
      profile_text: r.profileText,
    }));

    const notes: string[] = [];
    if (!r.usedImage && aiUseImage) notes.push('写真は読み込めなかったため文字情報のみで作成');
    if (r.short) notes.push('短めなので加筆をおすすめします');
    showToast(
      'AIの下書きを入れました（まだ保存されていません）' +
      (notes.length ? '。' + notes.join('・') : ''),
    );
  };

  // 今月の枠が尽きているか。枠が読めないときは押させる（サーバー側でも弾く）。
  // 写真あり・なしで枠は分かれない（第30便でオーナーが合算に確定）。運営アカウントは無制限。
  const aiOutOfQuota = aiQuota ? !aiQuota.unlimited && aiQuota.used >= aiQuota.limit : false;

  // ★ 素材がゼロのときだけ生成を止める（第30便）。
  //   画面の並びが「AIボタン → 特徴バッジ」なので、上から埋めるとバッジ前にボタンへ着く。
  //   ただしバッジ6個を必須にはしない（6は上限であって適正値ではなく、
  //   ボタンを押したいがために当てはまらないバッジを選ばせると、
  //   嘘のバッジからAIが嘘の紹介文を書き、検索用データも汚れるため）。
  //   写真かバッジのどちらか一方でもあれば、その人らしい文章は書ける（実測: バッジ1個でも可）。
  const aiNoMaterial = images.length === 0 && badges.length === 0;
  // 写真を使わない設定にしていて、バッジも無い＝文字素材が年齢・サイズだけになる場合も止める。
  const aiNoMaterialForText = !aiUseImage && badges.length === 0;
  // ★ 第880便（カッキーさん）: 特徴バッジは【3つ以上】必須。★ サーバー（therapistCopyCore）と同じ数。
  //   ★ サーバーは【保存済み】のバッジで数えるので、選んだだけ（未保存）のときも止めて「保存してから」と出す。
  const AI_MIN_BADGES = 3;
  const savedBadgeCount = therapist ? sanitizeBadges(therapist.feature_badges).length : 0;
  const aiFewBadges = badges.length < AI_MIN_BADGES;
  const aiBadgesUnsaved = !aiFewBadges && savedBadgeCount < AI_MIN_BADGES;
  const aiBlocked = aiNoMaterial || aiNoMaterialForText || aiFewBadges || aiBadgesUnsaved;

  const handleAiUndo = () => {
    if (!aiUndo) return;
    setForm((p) => ({ ...p, catchphrase: aiUndo.catchphrase, profile_text: aiUndo.profile_text }));
    setAiUndo(null);
    showToast('AI下書きを取り消して元の内容に戻しました');
  };

  // ───────── ★★★ 公開／非公開の切替（第216便・2026-09-08） ─────────
  //
  // ★★ 下の「保存」とは別の道。★ 押した瞬間に効く（★ 未保存の警告には混ぜない）。
  //   ★ 理由: 公開面の見え方が変わる操作なので、ほかの編集と一緒くたに保存させない。
  //     ★ 「文章を直しただけのつもりが非公開になっていた」を起こさない。
  // ★★★ 非公開にするときだけ聞く（★ 公開に戻すのは聞かない。★ 元に戻すだけなので）。
  const handleToggleActive = async () => {
    if (!therapist || activeSaving) return;
    const nowActive = therapist.is_active !== false;
    const name = therapist.name ?? 'このセラピスト';

    if (nowActive) {
      const ok = window.confirm(
        name + 'さんを非公開にします。\n\n' +
        '・フクエスのサイトから見えなくなります（プロフィール・店舗の在籍一覧・検索・ランキング）\n' +
        '・「今すぐ」が入っていれば外れます\n' +
        '・今日以降の出勤も休みにします（媒体連携をお使いの場合、次の反映で駅ちかからも降ります）\n' +
        '　※ 昨日までの出勤は残ります\n\n' +
        '公開に戻すのはいつでもできますが、出勤は戻りません（入れ直しになります）。\n\n' +
        '非公開にしますか？',
      );
      if (!ok) return;
    }

    setActiveSaving(true);
    const r = await setTherapistActive({
      therapistId, salonId: Number(therapist.salon_id), isActive: !nowActive,
    });
    setActiveSaving(false);

    if (!r.ok) { showToast(r.error); return; }

    // ★★ 画面の持っている値も新しくする。★ ここを忘れるとボタンの文字が古いまま残る
    //   （第173便の「比べる元も新しくする」と同じ話）。
    setTherapist((t) => (t === null ? t : { ...t, is_active: r.isActive }));

    // ★★★ 公開面のキャッシュを作り直す。★ ここ（クライアント）でやる。
    //   ★ 無効化の口は fetch('/api/revalidate') という相対URLなので、
    //     server action の中からは呼べない（★ 黙って失敗する）。★ 第216便で確認。
    //   ★ 在籍一覧・出勤・今すぐは店舗ページとトップにも出るので salon ごと無効化する。
    revalidateSalon(therapist.salon_id);
    revalidateTherapist(therapist.id);
    showToast(
      r.isActive
        ? name + 'さんを公開しました（出勤は入れ直してください）'
        : name + 'さんを非公開にしました'
          + (r.clearedShiftDays > 0 ? '（今日以降の出勤 ' + r.clearedShiftDays + '日ぶんを休みにしました）' : ''),
    );
  };

  /**
   * 転送先のうち【未保存の行】をまとめて保存する。下部の「保存」からも呼ぶ。
   * ★★ 第37便で判明した問題への対処。
   *   1画面に保存ボタンが2種類あり、下の大きい保存は転送先を保存していなかった。
   *   しかも正本のラジオ側が「保存しました」と出すため、
   *   【保存したつもりで実際は入っていない】ことに気づけなかった。
   *   下の保存でも画面全体が保存される形にして、取りこぼしを無くす。
   * @returns 失敗した場合はその理由。全部成功したら null。
   */
  const flushForwardRows = async (): Promise<string | null> => {
    const dirty = forwardRows.filter((r) => r.address.trim() !== r.saved);
    if (dirty.length === 0) return null;

    let firstError: string | null = null;
    const done: Array<{ provider: string; slot: number; address: string; removed: boolean }> = [];
    for (const r of dirty) {
      const res = await saveDiaryForward({ therapistId, provider: r.provider, slot: r.slot, address: r.address });
      if (!res.ok) { firstError = firstError ?? res.error; continue; }
      done.push({ provider: r.provider, slot: r.slot, address: r.address.trim(), removed: !res.data.saved });
    }

    setForwardRows((rs) => rs
      .map((x) => {
        const d = done.find((y) => y.provider === x.provider && y.slot === x.slot);
        return d ? { ...x, address: d.address, saved: d.address } : x;
      })
      // 空にして保存＝その枠は削除。ただし1枠目は入力欄として残す（未登録の状態に戻るだけ）。
      .filter((x) => {
        const d = done.find((y) => y.provider === x.provider && y.slot === x.slot);
        return !(d?.removed && x.slot > 1);
      }));
    return firstError;
  };

  const handleSave = async () => {
    if (!therapist) return;
    setSaving(true);

    // ★ 第988便: 保存はサーバーで（送ってよい項目だけサーバー側でも絞る）
    let error: { message: string; code?: string } | null = null;
    try {
      error = (await updateOwnerTherapist(therapist.id, {
        // ★ 第398便: コネックエフを使う店では、写真・年齢・サイズを書かない（★ コネックエフの値を上書きしない）
        ...(conecfOn ? {} : {
          // profile_image_url は1枚目を保存して既存表示との互換性を維持
          profile_image_url: images[0] ?? null,
          profile_images:    images,
          age:               form.age ?? null,
          body_type:         form.body_type ?? null,
        }),
        profile_text:      form.profile_text ?? null,
        catchphrase:       (form.catchphrase ?? '').trim().slice(0, 16) || null,
        // 念のため保存前に正規化（既知バッジのみ・カテゴリ順に並べ替え・最大 MAX_BADGES 件）
        feature_badges:    sanitizeBadges(badges),
      })).error;
    } catch {
      error = { message: '通信できませんでした。電波のよい場所で、もう一度押してください。' };
    }

    // ★ 転送先も一緒に保存する（下の「保存」で画面全体が保存される、という自然な期待に合わせる）。
    const fwdErr = await flushForwardRows();

    setSaving(false);
    if (!error) {
      // ★★ 2026-08-18（第23便）に revalidateTop() から差し替え。
      //   ここで保存しているのは特徴バッジ・年齢・体型・キャッチ・写真＝
      //   【店舗ページとセラピストページに出る情報】なのに、無効化していたのはトップ(/)だけだった。
      //   そのため「保存したのに反映されない（最大10分）」が起きていた。実際に古いままだった場所:
      //     /salon/{id}（セラピスト一覧）・/salon/{id}/schedule・/salon/{id}/therapists
      //     /therapist/{id}（本人ページ）・/hp/{slug}（公式ホームページ）
      //   revalidateSalon は既定でトップ(/)と全エリアページも無効化するので、
      //   従来 revalidateTop() が担っていたぶんはそのまま含まれている（減っていない）。
      revalidateSalon(therapist.salon_id);
      revalidateTherapist(therapist.id);
      // 差し替え・スロット削除で不要になった旧画像を掃除（best-effort・失敗しても保存は成立）。
      // 対象＝「DB保存済みだった画像」＋「このセッションでアップロードした画像」のうち最終形に残らなかったもの。
      const keep = new Set(images);
      const removedUrls = [...new Set([...savedImages, ...sessionUploadsRef.current])].filter(
        (u) => !keep.has(u),
      );
      if (removedUrls.length > 0) {
        cleanupTherapistPhotos({
          therapistId: therapist.id,
          salonId: Number(therapist.salon_id),
          urls: removedUrls,
        }).catch((e) => console.error('[therapist] 旧画像の掃除に失敗:', e));
      }
      setSavedImages(images);
      sessionUploadsRef.current = [];
      // ★★★ 第173便: 比べる元（＝いまDBに入っている値）も新しくする。
      //   ★ ここを忘れると、保存できたのに「まだ保存していない」と言い続ける。
      //   ★★ そうなると店舗様は警告を信じなくなり、★ 警告そのものが役に立たなくなる。
      setTherapist((t) => t === null ? t : ({
        ...t,
        profile_image_url: images[0] ?? null,
        profile_images: images,
        age: form.age ?? null,
        body_type: form.body_type ?? null,
        profile_text: form.profile_text ?? null,
        catchphrase: (form.catchphrase ?? '').trim().slice(0, 16) || null,
        feature_badges: sanitizeBadges(badges),
      }));
    }
    showToast(
      error ? (conecfLockMessage(error) ?? (/[ぁ-んァ-ン一-龥]/.test(error.message) ? error.message : '保存に失敗しました'))
        : fwdErr ? `保存しました（転送先だけ失敗: ${fwdErr}）`
        : '保存しました',
    );
  };

  // ───────── ★★★ まだ保存していない（第173便） ─────────
  //
  // ★★★ 発端（★ 2026-09-05 に実際に起きた）
  //   「保存ボタンを押してなかったです」（カッキーさん）→ ★ 30分ぶんの作業が消えた
  //   ★ 第37便でも同じことが起きている。★★ 2度起きたことは3度起きる。
  //
  // ★★ 設定も概念も増やさない。★ 見つけて言うだけ。★ 勝手に保存はしない。
  const dirtyFields = therapistDirtyFields(
    therapist === null ? null : {
      age: therapist.age, bodyType: therapist.body_type, profileText: therapist.profile_text,
      catchphrase: therapist.catchphrase, badges: therapist.feature_badges, images: savedImages,
    },
    {
      age: form.age ?? null, bodyType: form.body_type ?? null, profileText: form.profile_text ?? null,
      catchphrase: form.catchphrase ?? null, badges, images,
    },
    forwardRows.filter((r) => r.address.trim() !== r.saved).length,
  );
  const dirty = dirtyFields.length > 0;

  // ★★ タブを閉じる・再読み込み・ほかのサイトへ行く、を引き止める。
  //   ★ 文言はブラウザに無視されることがあるが、★ 確認そのものは必ず出る。
  useEffect(() => {
    if (!dirty) return;
    const onLeave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = therapistLeaveWarning();
      return e.returnValue;
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

  /**
   * ★ 画面の中のリンクで離れるとき。
   *   ★★ beforeunload はページ内の移動では出ない。★ そこは自分で聞く。
   *   ★ 「はい」なら普通に進む（★ 止めない。★ 決めるのは店舗様）
   */
  const confirmLeave = (e: React.MouseEvent) => {
    if (!dirty) return;
    if (!window.confirm(therapistLeaveWarning() + '\n\n離れますか？')) e.preventDefault();
  };

  const inputClass = 'w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200';
  const textareaClass = 'w-full px-3 py-2 rounded-xl border border-slate-200 text-sm bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200 resize-none';

  if (loadError) {
    return (
      <div className="min-h-screen bg-pink-50/30 flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl border border-rose-100 shadow-xl p-8 max-w-sm w-full text-center space-y-4">
          <p className="text-sm text-slate-500">{loadError}</p>
          <Link href={MYPAGE_BACK} className="text-xs text-pink-500 font-bold hover:underline">
            マイページに戻る
          </Link>
        </div>
      </div>
    );
  }

  if (!therapist) {
    return (
      <div className="min-h-screen bg-pink-50/30 flex items-center justify-center">
        <p className="text-slate-400 text-sm">読み込み中...</p>
      </div>
    );
  }

  return (
    // ★ PC（md 以上）は全体を 1.2 倍で描く（2026-09-08 昼・カッキーさんの指示）。
    //   ★ zoom はレイアウトごと拡大するので、fixed の保存バーも同じ倍率で付いてくる。★ スマホは等倍のまま。
    <div className="min-h-screen bg-pink-50/30 md:[zoom:1.2]">
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-white border border-pink-200 shadow-lg rounded-2xl px-6 py-3 text-sm font-bold text-pink-600">
          {toast}
        </div>
      )}

      <header className="bg-white border-b border-slate-100 sticky top-0 z-40">
        {staffSalonId !== null && <MypageStaffBar salonId={staffSalonId} salonName="" onOver={() => { clearStaffSalon(); setLoadError(STAFF_ENTRY_OVER); }} />}
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
          {/* ★★ 第173便: 未保存のまま戻ろうとしたら聞く。★ 止めはしない（★ 決めるのは店舗様） */}
          <Link href={MYPAGE_BACK} onClick={confirmLeave} className="text-slate-400 hover:text-pink-500 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </Link>
          <h1 className="text-base font-black text-slate-800 tracking-wide min-w-0 truncate">
            {therapist.name ?? 'セラピスト'} のプロフィール編集
          </h1>
          {/* ★★ 非公開のときだけ、いちばん上に出す（第216便）。
              ★ 下の切替カードまでスクロールしないと分からない、を無くす。
              ★ 公開中は何も出さない（★ 既定の状態にラベルを付けない）。 */}
          {therapist.is_active === false && (
            <span className="flex-none rounded-full bg-slate-700 text-white text-[10px] font-bold px-2.5 py-1">
              非公開
            </span>
          )}
        </div>
        {/* ★★★ 第173便: まだ保存していないことを、いつでも見える形で出す。
            ★ 「保存ボタンを押してなかったです」（2026-09-05）を二度起こさない。
            ★★ ヘッダーの中に置くので、下までスクロールしても消えない。
            ★ 押せば保存できる（★ 下まで戻らせない） */}
        {dirty && (
          <div className="border-t border-amber-200 bg-amber-50">
            <div className="max-w-2xl mx-auto px-4 py-2 flex items-center justify-between gap-3">
              <p className="text-[12px] text-amber-800 leading-relaxed min-w-0">
                {therapistDirtyNote(dirtyFields)}
              </p>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="flex-none px-4 py-1.5 rounded-xl bg-gradient-to-r from-pink-500 to-fuchsia-500 text-white font-bold text-xs shadow-sm disabled:opacity-50"
              >
                {saving ? '保存中…' : '保存する'}
              </button>
            </div>
          </div>
        )}
      </header>
      <SiteNoticeBanner />

      <main className="max-w-2xl mx-auto px-4 pt-6 pb-24 space-y-5">

        {conecfOn && (
          <div className="bg-indigo-50 rounded-3xl border border-indigo-200 p-4 space-y-1">
            <p className="text-xs font-black text-indigo-700">写真・年齢・サイズ・公開は、コネックエフで編集します</p>
            <p className="text-[11px] text-indigo-900/70">この画面では、キャッチ・紹介文・特徴バッジだけ変えられます。</p>
            <a href={`https://conecf.com/girls/${therapistId}`} target="_blank" rel="noopener noreferrer" className="inline-block text-xs font-bold text-indigo-600 underline">
              コネックエフで開く ›
            </a>
          </div>
        )}

        {/* プロフィール画像（最大5枚） */}
        <div className={`bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-3 ${conecfOn ? 'pointer-events-none opacity-50' : ''}`} aria-disabled={conecfOn}>
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-700">プロフィール画像</h2>
            <span className="text-[10px] text-slate-400">{images.length} / {MAX_IMAGES}枚</span>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
            {/* 既存スロット：プレビュー＋変更／削除 */}
            {images.map((url, i) => (
              <div key={i} className="space-y-1.5">
                <div className="relative aspect-square rounded-2xl border border-pink-100 overflow-hidden bg-slate-50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`プロフィール画像${i + 1}`} className="w-full h-full object-cover" />
                  {i === 0 && (
                    <span className="absolute top-1 left-1 bg-pink-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full">
                      メイン
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleImageRemove(i)}
                    aria-label="削除"
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/55 text-white text-xs flex items-center justify-center hover:bg-black/75 transition-colors"
                  >
                    ×
                  </button>
                </div>
                <label className="block text-center bg-white border border-slate-200 text-slate-500 text-[10px] font-bold py-1 rounded-lg cursor-pointer hover:border-pink-300 hover:text-pink-500 transition-colors">
                  {uploadingSlot === i ? '...' : '変更'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleImageUpload(e, i)}
                    disabled={uploadingSlot !== null}
                    className="hidden"
                  />
                </label>
              </div>
            ))}

            {/* 追加スロット（5枚未満のとき1つだけ表示） */}
            {images.length < MAX_IMAGES && (
              <div className="space-y-1.5">
                <label className="flex flex-col items-center justify-center aspect-square rounded-2xl border-2 border-dashed border-pink-200 bg-pink-50/40 text-pink-400 cursor-pointer hover:bg-pink-50 transition-colors">
                  {uploadingSlot === images.length ? (
                    <span className="text-[10px] font-bold">アップ中...</span>
                  ) : (
                    <>
                      <span className="text-2xl leading-none">＋</span>
                      <span className="text-[10px] font-bold mt-0.5">追加</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleImageUpload(e, images.length)}
                    disabled={uploadingSlot !== null}
                    className="hidden"
                  />
                </label>
              </div>
            )}
          </div>

          {/* ★ 推奨サイズだけ残す（2026-09-08 昼・カッキーさんの指示）。
              ★ 「1枚目がメイン画像として…」の後半は外した。 */}
          <p className="text-[10px] text-slate-400">
            推奨：縦長（3:4）1080×1440px／JPEG・PNG・WebP、5MBまで。
          </p>

          {/* ★ ここにあった保存ボタン（2026-09-06）は 2026-09-08 昼に外した（カッキーさんの指示）。
              ★ 画面下に固定した保存バーができたので、下まで戻る不便は無くなった。 */}
        </div>

        {/* ★ 年齢とスタイルを1つの箱にした（2026-09-06・カッキーさんの指示）。
            ★ 年齢の箱を無くし、スタイルの並びの先頭に年齢を入れただけ。
            ★ 保存の中身は今までと同じ（年齢＝age、T/B/CUP/W/H＝body_type）。 */}
        <div className={`bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-3 ${conecfOn ? 'pointer-events-none opacity-50' : ''}`} aria-disabled={conecfOn}>
          {/* ★ 保存値は見出しの右横に（2026-09-08 昼・カッキーさんの指示）。★ 下に置いていた1行を移しただけ。 */}
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-black text-slate-700">年齢・スタイル</h2>
            {form.body_type && (
              <p className="text-[10px] text-slate-400 min-w-0 truncate">
                保存値: <span className="font-mono text-slate-600">{form.body_type}</span>
              </p>
            )}
          </div>
          <div className="grid grid-cols-6 gap-2">
            {/* 年齢（★ 保存先だけ他と違うので、並びの中でここだけ別に書く） */}
            <div className="flex flex-col items-center gap-0.5">
              <span className="text-[10px] font-bold text-slate-400">年齢</span>
              <input
                type="number"
                min="18"
                max="99"
                placeholder="22"
                value={(form.age ?? '').replace(/[^0-9]/g, '') || ''}
                onChange={(e) => setForm((p) => ({ ...p, age: e.target.value }))}
                className="w-full px-1.5 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200 text-center"
              />
            </div>
            {(
              [
                { key: 'height', label: 'T',   placeholder: '160', type: 'number' },
                { key: 'bust',   label: 'B',   placeholder: '85',  type: 'number' },
                { key: 'cup',    label: 'CUP', placeholder: 'D',   type: 'text'   },
                { key: 'waist',  label: 'W',   placeholder: '58',  type: 'number' },
                { key: 'hip',    label: 'H',   placeholder: '85',  type: 'number' },
              ] as { key: keyof BodyParts; label: string; placeholder: string; type: string }[]
            ).map(({ key, label, placeholder, type }) => (
              <div key={key} className="flex flex-col items-center gap-0.5">
                <span className="text-[10px] font-bold text-slate-400">{label}</span>
                <input
                  type={type}
                  placeholder={placeholder}
                  value={bodyParts[key] ?? ''}
                  onChange={(e) => updateBodyPart(key, e.target.value)}
                  className="w-full px-1.5 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200 text-center"
                />
              </div>
            ))}
          </div>
        </div>

        {/* AI下書き（第30便）。キャッチ＋詳細プロフィールをまとめて生成してフォームに入れる。 */}
        <div className="bg-gradient-to-br from-violet-50 to-pink-50 rounded-3xl border border-violet-100 shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-black text-violet-800">AIで下書きを作る</h2>
            {aiQuota && (
              <span className="text-[10px] font-bold text-violet-600 bg-white/70 rounded-full px-2 py-0.5 whitespace-nowrap">
                {aiQuota.unlimited
                  ? '運営アカウント（回数制限なし）'
                  : `今月の残り ${Math.max(0, aiQuota.limit - aiQuota.used)}回 / ${aiQuota.limit}回`}
              </span>
            )}
          </div>
          {/* ★ 文面は 2026-09-08 昼にカッキーさんが短くしたもの。 */}
          <p className="text-[11px] text-violet-900/70 leading-relaxed">
            年齢・サイズ・特徴バッジ（と写真）から、キャッチフレーズと詳細プロフィールを作成。内容を確認後、保存してください。回数は毎月1日にリセットされます。
          </p>

          <label className="flex items-center gap-2 text-[11px] font-bold text-violet-900/80 cursor-pointer">
            <input
              type="checkbox"
              className="accent-violet-600 w-4 h-4"
              checked={aiUseImage}
              onChange={(e) => setAiUseImage(e.target.checked)}
              disabled={aiLoading}
            />
            プロフィール写真も見て書く（写真情報も加えて作成）
          </label>

          {/* 素材ゼロ＝止める。無駄に1回消費させないため、押す前に理由を出す。 */}
          {aiBlocked ? (
            <p className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
              {aiFewBadges
                ? `下の「特徴バッジ」を3つ以上選んでから作成してください（現在 ${badges.length}つ）。`
                : aiBadgesUnsaved
                  ? '特徴バッジを選びました。いちど「保存する」を押してから作成してください。'
                  : aiNoMaterial
                    ? 'まだ材料がありません。プロフィール写真を登録するか、下の「特徴バッジ」を選んでから作成してください。'
                    : '写真を使わない設定のときは、下の「特徴バッジ」を選んでから作成してください。'}
            </p>
          ) : null /* ★ 第880便: バッジ3つ未満は上で止めるので、「このまま作ることもできます」の案内は外した */}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAiDraft}
              disabled={aiLoading || aiOutOfQuota || aiBlocked}
              className="rounded-full bg-violet-600 hover:bg-violet-700 disabled:bg-violet-300 text-white text-xs font-black px-5 py-2.5 transition-colors"
            >
              {aiLoading
                ? '作成中…（20秒ほどかかります）'
                : aiOutOfQuota
                  ? '今月の回数を使い切りました'
                  : aiBlocked
                    ? (aiFewBadges ? '特徴バッジを3つ以上選んでください' : aiBadgesUnsaved ? '先に保存してください' : '写真かバッジを設定してください')
                    : 'AIで下書きを作る'}
            </button>
            {aiUndo && !aiLoading && (
              <button
                type="button"
                onClick={handleAiUndo}
                className="rounded-full bg-white border border-violet-200 text-violet-700 text-xs font-bold px-4 py-2.5 hover:bg-violet-50 transition-colors"
              >
                元に戻す
              </button>
            )}
          </div>
        </div>

        {/* キャッチフレーズ */}
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-700">キャッチフレーズ</h2>
            <span className="text-[11px] font-bold text-slate-500">{(form.catchphrase ?? '').length} / 16</span>
          </div>
          <input
            type="text"
            maxLength={16}
            className={inputClass}
            placeholder="例：癒しの時間をあなたに"
            value={form.catchphrase ?? ''}
            onChange={(e) => setForm((p) => ({ ...p, catchphrase: e.target.value.slice(0, 16) }))}
          />
        </div>

        {/* 詳細プロフィール */}
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-3">
          <h2 className="text-sm font-black text-slate-700">詳細プロフィール</h2>
          {/* ★ 目に見える枠の高さは 5行 → 15行 →【20行】（2026-09-06・カッキーさんの指示）。
              ★ 中の文をスクロールせずに見渡せるようにするため。★ 保存する中身は変わらない。 */}
          <textarea
            rows={20}
            className={textareaClass}
            placeholder="セラピストの自己紹介文を入力してください"
            value={form.profile_text ?? ''}
            onChange={(e) => setForm((p) => ({ ...p, profile_text: e.target.value }))}
          />
        </div>

        {/* 特徴バッジ（上限は therapistBadges.ts の MAX_BADGES。見出しの数字もそこから引いている） */}
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black text-slate-700">
              特徴バッジ
              <span className="text-[11px] font-normal text-slate-400 ml-1">（最大{MAX_BADGES}つ）</span>
            </h2>
            <span className="text-[11px] font-bold text-slate-500">{badges.length} / {MAX_BADGES} 選択中</span>
          </div>

          {/* 設定を促す訴求文：検索・特徴別ページへの露出メリットを明記して設定率を上げる。 */}
          <p className="text-[11px] text-pink-700 bg-pink-50 border border-pink-100 rounded-xl px-3 py-2 leading-relaxed">
            設定すると特徴検索・特徴別ページに載り、お客様に見つけてもらいやすくなります。
          </p>

          {BADGE_CATEGORY_ORDER.map((cat) => {
            const colors = BADGE_CATEGORY_COLORS[cat];
            const atMax = badges.length >= MAX_BADGES;
            return (
              <div key={cat}>
                <p className="text-[11px] font-bold text-slate-400 mb-1.5 flex items-center gap-1.5">
                  {BADGE_CATEGORY_LABELS[cat]}
                  {/* カテゴリの色見本（fill=背景 / border=枠線。色は therapistBadges を参照） */}
                  <span
                    aria-hidden
                    className="inline-block w-4 h-2.5 rounded-full border"
                    style={{ backgroundColor: colors.fill, borderColor: colors.border }}
                  />
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {BADGES_BY_CATEGORY[cat].map((label) => {
                    const selected = badges.includes(label);
                    const disabled = !selected && atMax;
                    return (
                      <button
                        key={label}
                        type="button"
                        disabled={disabled}
                        onClick={() => toggleBadge(label)}
                        className={`relative inline-flex items-center px-3 py-1.5 rounded-full text-xs font-bold border-2 transition-colors ${disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
                        style={
                          selected
                            ? { backgroundColor: colors.fill, color: colors.text, borderColor: colors.text }
                            : { backgroundColor: '#F9FAFB', color: '#9CA3AF', borderColor: '#E5E7EB' }
                        }
                        aria-pressed={selected}
                      >
                        {label}
                        {selected && (
                          <span
                            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full flex items-center justify-center"
                            style={{ backgroundColor: colors.text, color: '#ffffff' }}
                          >
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M20 6L9 17l-5-5" />
                            </svg>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* ★ ここにあった保存ボタン（2026-09-06）は 2026-09-08 昼に外した（画面下の保存バーへ）。 */}
        </div>

        {/* 写メ日記 メール投稿アドレス（2026-08-21 第27便）。
            ベンリー等の更新代行システムの「日記転送先」にこのアドレスを登録すると、
            件名=タイトル・本文=日記・添付=写真 のメールで自動投稿される。 */}
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-3">
          <h2 className="text-sm font-black text-slate-700">写メ日記 メール投稿アドレス</h2>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            メールからも写メ日記が投稿できます。件名がタイトル、本文が日記、添付画像が写真です。
          </p>
          {diaryMailAddress ? (
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 truncate rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">{diaryMailAddress}</code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(diaryMailAddress).then(
                    () => showToast('アドレスをコピーしました'),
                    () => showToast('コピーに失敗しました'),
                  );
                }}
                className="flex-shrink-0 px-3 py-2 rounded-xl border border-pink-200 text-pink-600 text-xs font-bold hover:bg-pink-50 transition-colors"
              >
                コピー
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-slate-400">{diaryMailError || '読み込み中...'}</p>
          )}
          <p className="text-[10px] text-amber-600 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2 leading-relaxed">
            ※ このアドレスを知っている人は誰でもこのセラピストとして日記を投稿できます。取り扱いにご注意ください。
          </p>
        </div>

        {/* 写メ日記の転送先（第36便・第2弾）。
            フクエスで書いた日記を、駅ちか／エステラブの投稿用アドレスへ自動で送る。
            ★ 上のカードとは向きが逆（あちらは受け取る側、こちらは送る側）。
            ★ 送るかどうかは店舗単位の「どこで書くか」で決まる。ここは宛先の登録だけ。 */}
        <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-4">
          <h2 className="text-sm font-black text-slate-700">写メ日記の転送先</h2>

          {/* ★ 第879便（カッキーさん）: 写メ日記を投稿するにはセラピストページとの連携が必要、の説明と連携のメール入力 */}
          <div className="space-y-2 pb-3 border-b border-slate-100">
            <p className="text-xs font-bold text-slate-600">セラピストページ連携</p>
            <CastLinkField
              therapistId={Number(therapistId)}
              salonId={Number(therapist.salon_id)}
              viewHref={`/mypage/cast-view/${encodeURIComponent(String(therapistId))}`}
              onToast={showToast}
              tone="pink"
              note={(
                <div className="text-[11px] text-slate-600 bg-pink-50/60 border border-pink-100 rounded-xl px-3 py-2 leading-relaxed space-y-0.5">
                  <p>・写メ日記の同時投稿は、<b className="font-bold">フクエスからの投稿が必須</b>です。</p>
                  <p>・セラピストが写メ日記を投稿するには、<b className="font-bold">セラピストページとの連携が必要</b>です。</p>
                  <p>・入力するのは、セラピストさんが確認できるメールアドレスです。ご本人に教えてもらって入力し、連携してください。</p>
                  <p className="text-slate-500">「招待メールを送る」を押すと、本人に招待メールが届きます（メールのリンクからパスワードを決めると連携されます）。下の「保存する」とは別です。</p>
                </div>
              )}
            />
          </div>

          {/* ★★★ 第152便（2026-09-05）: この枠をまるごと外した。
              ★ 元は「店舗全体の設定（写メ日記をどこで書くか）」を読めるようにする枠で、
                中に /mypage/media/diary へのリンクがあった。
              ★★★ 外した理由は【表示の good/bad ではない】:
                いま店舗様のマイページには**外部の代行業者様も入れる**。
                マイページ側の媒体連携の入口は `mediaVisible` で出し分けているが、
                **この枠だけが誰にでも描かれていた。** ★ ここから機能の存在が読める。
              ★★ 元に戻すときは、必ず `mediaVisible` と同じ出し分け（canSeeMedia）を通すこと。
                ★ hidden にしない。★ 描かない（ページの中身から読めてしまうため・第54便）。
              ★ 失う情報: 「いまは送っていません」の断り（第116便の筋）。
                ★ 同じことは媒体連携の「写メ日記の投稿先」で読める。 */}

          {/* 媒体ごとの宛先 */}
          <p className="text-[11px] text-slate-400 leading-relaxed">
            各媒体で発行された「日記の投稿用メールアドレス」を貼ってください。空なら送りません。
          </p>
          {forwardError ? (
            <p className="text-[11px] text-rose-600 bg-rose-50 border border-rose-100 rounded-xl px-3 py-2 leading-relaxed">
              読み込めませんでした: {forwardError}
            </p>
          ) : !forwardLoaded ? (
            <p className="text-[11px] text-slate-400">読み込み中...</p>
          ) : (
            // ★ 呼び名は mediaAudit.PROVIDER_LABELS に合わせる（2026-08-30）。
            //   ★ ここだけ「エスラブ」になっていて、媒体連携の画面と食い違っていた。
            //     店舗が読む文言なので、1つの言い方に揃える。
            [{ p: 'ekichika', label: '駅ちか' }, { p: 'esulove', label: 'エステラブ' }].map((m) => {
              const mediaRows = forwardRows.filter((r) => r.provider === m.p).sort((a, b) => a.slot - b.slot);
              return (
                <div key={m.p} className="space-y-2">
                  <label className="block text-[11px] font-bold text-slate-500">{m.label}</label>
                  {mediaRows.length === 0 ? (
                    <p className="text-[11px] text-slate-400">未登録</p>
                  ) : mediaRows.map((row) => {
                    const rowKey = `${m.p}:${row.slot}`;
                    const suffix = row.slot > 1 ? `（${row.slot}枠目）` : '';
                    // ★ 入力しただけで保存したつもりにならないよう、未保存を目に見える形で出す（第37便）。
                    const dirty = row.address.trim() !== row.saved;
                    return (
                      <div key={rowKey} className="space-y-1">
                        <div className="flex items-center gap-2">
                          {row.slot > 1 && <span className="text-[10px] text-slate-400">{row.slot}枠目</span>}
                          {dirty && (
                            <span className="text-[10px] font-bold text-rose-600 bg-rose-50 border border-rose-100 rounded-full px-2 py-0.5">
                              未保存
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="email" inputMode="email" autoComplete="off" placeholder="未登録"
                            value={row.address}
                            onChange={(e) => setForwardRows((rs) => rs.map((x) => (x.provider === m.p && x.slot === row.slot ? { ...x, address: e.target.value } : x)))}
                            className="flex-1 min-w-0 rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-700 focus:border-pink-300 focus:outline-none"
                          />
                          <button
                            type="button" disabled={forwardSaving === rowKey}
                            onClick={async () => {
                              setForwardSaving(rowKey);
                              const r = await saveDiaryForward({ therapistId, provider: m.p, slot: row.slot, address: row.address });
                              setForwardSaving(null);
                              if (!r.ok) { showToast(r.error); return; }
                              const v = row.address.trim();
                              if (r.data.saved) {
                                setForwardRows((rs) => rs.map((x) => (x.provider === m.p && x.slot === row.slot ? { ...x, address: v, saved: v } : x)));
                                showToast(`${m.label}${suffix}の宛先を保存しました`);
                              } else if (row.slot > 1) {
                                setForwardRows((rs) => rs.filter((x) => !(x.provider === m.p && x.slot === row.slot)));
                                showToast(`${m.label}${suffix}の枠を削除しました`);
                              } else {
                                // 1枠目は入力欄として残す（未登録の状態に戻るだけ）
                                setForwardRows((rs) => rs.map((x) => (x.provider === m.p && x.slot === row.slot ? { ...x, address: '', saved: '' } : x)));
                                showToast(`${m.label}へは送らない設定にしました`);
                              }
                            }}
                            className="flex-shrink-0 px-3 py-2 rounded-xl border border-pink-200 text-pink-600 text-xs font-bold hover:bg-pink-50 transition-colors disabled:opacity-50"
                          >
                            {forwardSaving === rowKey ? '保存中...' : '保存'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {/* ★ 第731便（カッキーさん）: 「＋ 枠を追加」は外した。★ 1人につきサイト1か所。★ 既に入っている2枠目以降はそのまま出る */}
                </div>
              );
            })
          )}
          <p className="text-[10px] text-amber-600 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2 leading-relaxed">
            ※ この宛先を知っている人は誰でもこのセラピストとして各媒体に投稿できます。取り扱いにご注意ください。
          </p>
        </div>

        {/* ★★★ 公開／非公開（第216便・2026-09-08）
            ★ 保存先は is_active（第34便で入れた列）。★ 公開側は元からこの列で全部絞っている。
            ★★ いちばん下に置く。★ めったに押さないもの・押すと公開面が変わるものなので、
              日々の編集（写真・文章・バッジ）の流れの中に置かない。
            ★ このカードには保存ボタンを付けない。★ ボタンを押した瞬間に効く。 */}
        {/* ★ 2026-09-08 昼・カッキーさんの指示で【1行】に詰めた（縦幅を短く）。
            ★ 見出し・札・ボタンを横に並べ、注意書きは枠なしの1行。★ 動きは変えていない。 */}
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm px-5 py-3 space-y-1.5">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-black text-slate-700">サイトへの掲載</h2>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                therapist.is_active === false
                  ? 'bg-slate-100 text-slate-600 border border-slate-200'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              }`}
            >
              {therapist.is_active === false ? '非公開' : '公開中'}
            </span>
            <button
              type="button"
              onClick={handleToggleActive}
              disabled={activeSaving || conecfOn}
              className={`ml-auto px-4 py-1.5 rounded-xl font-bold text-xs shadow-sm disabled:opacity-50 transition-colors ${
                therapist.is_active === false
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white'
                  : 'bg-white border border-slate-300 text-slate-600 hover:border-slate-400'
              }`}
            >
              {activeSaving
                ? '切り替え中...'
                : therapist.is_active === false
                  ? '公開する'
                  : '非公開にする'}
            </button>
          </div>
          {/* ★ 「非公開」と「削除」は別物（★ マイページの削除は写真・日記ごと消える・戻せない）。 */}
          <p className="text-[10px] text-slate-400 leading-relaxed">
            ※ 退店の際も削除より「非公開」がおすすめです。削除はプロフィール・写真・写メ日記が消え、戻せません。
          </p>
          {/* ★ 第1223便（カッキーさん）: 非公開にしても、セラピストページ連携の紐付けが残っていれば本人は /cast に入れる（スケジュールも読める）。退店のときは紐付け解除も案内する */}
          <p className="text-[10px] text-slate-400 leading-relaxed">
            ※ 退店のときは、マイページの「セラピストページ連携」で「紐付け解除」もしてください。非公開にしただけでは、本人はセラピストページ（スケジュール・写メ日記）に入れたままです。
          </p>
        </div>

      </main>

      {/* ★★ 画面下に固定した保存バー（2026-09-08 昼・カッキーさんの指示）。
          ★ スクロールしても消えない。★ 上の各カードの「保存」と同じ handleSave を呼ぶ（★ 新しい道は作らない・第37便）。
          ★ 「マイページに戻る」も未保存なら聞く（confirmLeave・第173便）。
          ★ main の下端に pb-24 を足してあるので、いちばん下のカードがバーに隠れない。 */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-100 shadow-[0_-4px_12px_rgba(0,0,0,0.04)]">
        {/* ★ 「← 戻る」と「保存する」を横に並べる（2026-09-08 昼・カッキーさんの指示）。
            ★ 前の形（戻るを absolute で左端）はスマホで保存ボタンと重なった。
            ★ flex で並べて、保存が残りの幅を取る（flex-1）。★ 「マイページに戻る」は長いので「戻る」。 */}
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center gap-3">
          <Link
            href={MYPAGE_BACK}
            onClick={confirmLeave}
            className="flex-none px-4 py-3 rounded-2xl border border-slate-200 text-slate-500 text-sm font-bold hover:border-pink-300 hover:text-pink-500 transition-colors whitespace-nowrap"
          >
            ← 戻る
          </Link>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="flex-1 px-8 py-3 rounded-2xl bg-gradient-to-r from-pink-500 to-fuchsia-500 text-white font-black text-base shadow-md disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存する'}
          </button>
        </div>
      </div>
    </div>
  );
}