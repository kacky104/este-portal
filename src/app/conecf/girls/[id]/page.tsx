'use client';

import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { uploadFileName } from '../../conecfClientUtil';
import { ConecfShell } from '../../ConecfShell';
import { useConecfHref } from '../../ConecfBase';
import { useConecfActing } from '../../ConecfSession';
import { OPERATOR_NOT_YET_MESSAGE } from '@/lib/conecfActing';
import { useToast } from '@/app/components/useToast';
import { createClient } from '@/app/lib/supabase/client';
import { STORAGE_CACHE_CONTROL } from '@/app/lib/storage';
import { toTherapistPhoto, THERAPIST_PHOTO_FORMAT_ERROR } from '@/app/lib/compressImage';
import { revalidateSalon, revalidateTherapist } from '@/app/lib/revalidateTop';
import { cleanupTherapistPhotos, setTherapistActive } from '@/app/actions/therapistAdmin';
import { listConecfFreshPhotoSites } from '@/app/actions/conecfGirls';
import { FUKUES_TARGET_NOTE } from '@/lib/conecfTargets';
import { GirlExtraTab } from './GirlExtraTabs';
import { GirlDiaryTab } from './GirlDiaryTab';
import { useSitePush } from './useSitePush';
import { sitePushToast, type SitePushOutcome } from '@/lib/conecfSitePush';
import { PhotoRemoveConfirm } from '../PhotoRemoveConfirm';
import { DeleteGirlPanel } from './DeleteGirlPanel';
import { CastLinkField } from './CastLinkField';
import {
  getConecfGirl, saveConecfGirl, saveConecfGirlImages, saveConecfGirlTargets, type ConecfGirlDetail,
} from '@/app/actions/conecfGirls';
import {
  CONECF_CUPS, CONECF_BLOOD_TYPES, CONECF_MAX_IMAGES, CONECF_NAME_MAX,
} from '@/lib/conecfGirl';

// コネックエフ「女性プロフィール編集」（第398便・1c・2026-09-17）。
// ★ タブはベンリーに寄せた：基本情報／画像／送り先サイト。★ タブごとに保存（★ 押したタブのぶんだけ書く）。
// ★ 保存した値はフクエスの表示にそのまま出る（therapists を直接更新）。

const supabase = createClient();
const BUCKET = 'therapist-photos';
const CARD = 'bg-white border border-slate-200 shadow-[0_1px_2px_rgba(31,35,51,0.05)]';
const INPUT = 'w-full border border-slate-200 bg-white px-3 py-2 text-[15px] focus:outline-none focus:ring-2 focus:ring-indigo-200';
type Tab = 'basic' | 'fukues' | 'ekichika' | 'esutama' | 'diary' | 'images' | 'sites';
type Form = ConecfGirlDetail['form'];

// ★ 第446便: 「推奨」の札はやめた（★ 残すのは「必須」だけ）
function Field({ label, badge, children }: { label: string; badge?: '必須'; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-1.5 sm:gap-3 items-start py-2.5 border-b border-slate-100 last:border-b-0">
      <div className="flex items-center gap-1.5 pt-2">
        {badge && (
          <span className="rounded text-[10.5px] font-bold px-1.5 py-0.5 text-rose-600 bg-rose-50 ring-1 ring-rose-100">{badge}</span>
        )}
        <span className="text-[14px] font-bold text-slate-600">{label}</span>
      </div>
      <div>{children}</div>
    </div>
  );
}

// ★ 第764便（カッキーさん）: 2項目を1行に（入店日＋年齢・カップ＋血液型）。★ 左右の見出しの位置がそろうよう同じ列幅
function PairLabel({ label, badge }: { label: string; badge?: '必須' }) {
  return (
    <div className="flex items-center gap-1.5 pt-2">
      {badge && <span className="rounded text-[10.5px] font-bold px-1.5 py-0.5 text-rose-600 bg-rose-50 ring-1 ring-rose-100">{badge}</span>}
      <span className="text-[14px] font-bold text-slate-600">{label}</span>
    </div>
  );
}
function FieldPair({ a, b }: { a: { label: string; badge?: '必須'; children: React.ReactNode }; b: { label: string; badge?: '必須'; children: React.ReactNode } }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[150px_minmax(0,1fr)_110px_minmax(0,1fr)] gap-1.5 sm:gap-3 items-start py-2.5 border-b border-slate-100 last:border-b-0">
      <PairLabel label={a.label} badge={a.badge} />
      <div>{a.children}</div>
      <PairLabel label={b.label} badge={b.badge} />
      <div>{b.children}</div>
    </div>
  );
}

function EditBody({ id, enabled, onToast, initialTab = 'basic', autoInvite = false }: { id: number; enabled: boolean; onToast: (m: string) => void; initialTab?: Tab; autoInvite?: boolean }) {
  const acting = useConecfActing();
  const href = useConecfHref();
  const [d, setD] = useState<ConecfGirlDetail | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>(initialTab);
  // ★ 第889便: 新規登録の直後だけ小窓を開く（★ 閉じたら、タブを行き来しても再び開かない）
  const [autoInv, setAutoInv] = useState(autoInvite);
  // ★ 第1501便（2026-10-15・カッキーさん）: 新規登録の直後だけ「次にやること」を出す。
  //   10/14 の「新人の写メ日記が駅ちかに載らない」は、登録のあとにやることが1か所にまとまっていなかったのも一因。
  //   ★ 閉じたら再び出ない（再読み込みでは ?invite=1 が消えているので出ない）。
  const [showNext, setShowNext] = useState(autoInvite);
  const [form, setForm] = useState<Form | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [sites, setSites] = useState<ConecfGirlDetail['sites']>([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<number | null>(null);
  const [sessionUploads, setSessionUploads] = useState<string[]>([]);
  // ★ 第734便: 駅ちか・エステ魂への更新（基本情報・画像のタブの「保存して更新」用）
  const pushEk = useSitePush('ekichika', id, enabled, onToast);
  const pushEs = useSitePush('esutama', id, enabled, onToast);

  useEffect(() => {
    let alive = true;
    getConecfGirl({ id }).then((res) => {
      if (!alive) return;
      if (!res.ok) { setError(res.error); return; }
      setD(res.data); setForm(res.data.form); setImages(res.data.images); setSites(res.data.sites);
    }).catch(() => { if (alive) setError('読み込めませんでした'); });
    return () => { alive = false; };
  }, [id]);

  if (error) {
    return (
      <div className={`${CARD} p-5 space-y-2`}>
        <p className="text-[14px] text-slate-500">{error}</p>
        <Link href={href('/girls')} className="text-[14px] font-bold text-indigo-600 underline">セラピスト一覧へ戻る</Link>
      </div>
    );
  }
  if (!d || !form) return <div className={`${CARD} p-5 text-[14px] text-slate-400`}>読み込み中…</div>;

  const set = (k: keyof Form, v: string | boolean) => setForm((f) => (f ? { ...f, [k]: v } : f));

  // ★ 第1505便（カッキーさん・案2）: 「保存」だけでも、相手サイトに【写真をまだ1枚も送っていない】子（登録直後）は、そのサイトへ自動で送る。
  //   店舗様が「保存」だけ押して「サイトに写真が出ない」になるのを防ぐ。★ 写真が1枚でも送られたら、今までどおり「保存して更新」。
  //   ★ 送るのは、コネックエフに写真が1枚以上あるとき【か、お店の既定画像があるとき】。
  //   ★★ 第1721便（2026-11-02・ラビリンス様のあこさんで気づいた）: 第1549便で「写真が無い子はお店の既定画像を1枚目として送る」ようになったのに、
  //     ここが「写真0枚なら送らない」のままだった → 写真の無い新人は「保存」を何度押しても駅ちかへ行かず、プロフィール・ジャンルが反映されなかった。
  //     既定画像も無いときだけ送らない（送っても駅ちかが1枚目の写真が無いと断るため）。
  const autoPushFresh = async (currentImages: string[]): Promise<string> => {
    if (!enabled) return '';
    if (currentImages.length === 0 && !d?.hasSalonPlaceholder) return '';
    const fresh = await listConecfFreshPhotoSites({ id }).catch(() => null);
    if (!fresh || !fresh.ok || fresh.data.providers.length === 0) return '';
    const outs: SitePushOutcome[] = [];
    if (fresh.data.providers.includes('ekichika')) { const a = await pushEk.onUpdate({ quiet: true, silent: true }); if (a) outs.push(a); }
    if (fresh.data.providers.includes('esutama')) { const b = await pushEs.onUpdate({ quiet: true, silent: true }); if (b) outs.push(b); }
    const msg = sitePushToast(outs);
    return msg ? '写真をまだ送っていなかったので、あわせて送りました。' + msg : '';
  };

  const onSaveBasic = async (): Promise<boolean> => {
    setSaving(true);
    const res = await saveConecfGirl({ id, values: { ...form, ageFromBirth: false } });
    setSaving(false);
    if (!res.ok) { onToast(res.error); return false; }
    setForm((f) => (f ? { ...f, age: res.data.age ?? '' } : f));
    void revalidateSalon(d.salonId); void revalidateTherapist(id);
    onToast('保存しました（フクエスにも反映しました）');
    return true;
  };

  const onToggleActive = async () => {
    const next = !form.isActive;
    setSaving(true);
    const res = await setTherapistActive({ therapistId: id, salonId: d.salonId, isActive: next, via: 'conecf' });
    setSaving(false);
    if (!res.ok) { onToast(res.error); return; }
    set('isActive', next);
    void revalidateSalon(d.salonId); void revalidateTherapist(id);
    onToast(next ? '公開にしました' : '非公開にしました（今すぐと、この先の出勤は外しました）');
  };

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>, slot: number) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    // ★ 第1399便: 写真のアップロードはブラウザから直接。運営がほかの人の店を操作中は、まだ使えない（次の便で対応）
    if (acting) { onToast(OPERATOR_NOT_YET_MESSAGE); return; }
    setUploading(slot);
    // ★★ 第2099便: 必ず jpg / png にしてから保存する（WebP・HEIC は駅ちか・エステ魂へ送れない）
    const photo = await toTherapistPhoto(file);
    if (!photo) { setUploading(null); onToast(THERAPIST_PHOTO_FORMAT_ERROR); return; }
    const path = uploadFileName(id, photo.ext);
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, photo.blob, { cacheControl: STORAGE_CACHE_CONTROL, contentType: photo.contentType });
    setUploading(null);
    if (upErr) { onToast('アップロードに失敗しました: ' + upErr.message); return; }
    const url = supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    setSessionUploads((p) => [...p, url]);
    setImages((prev) => {
      const next = [...prev];
      if (slot < next.length) next[slot] = url; else next.push(url);
      return next.slice(0, CONECF_MAX_IMAGES);
    });
    onToast('アップロードしました（保存を押すと反映されます）');
  };

  const onSaveImages = async (): Promise<boolean> => {
    setSaving(true);
    const before = d.images;
    const res = await saveConecfGirlImages({ id, images });
    setSaving(false);
    if (!res.ok) { onToast(res.error); return false; }
    const keep = new Set(res.data.images);
    const removed = [...new Set([...before, ...sessionUploads])].filter((u) => !keep.has(u));
    if (removed.length > 0) void cleanupTherapistPhotos({ therapistId: String(id), salonId: d.salonId, urls: removed }).catch(() => {});
    setSessionUploads([]);
    setD((x) => (x ? { ...x, images: res.data.images } : x));
    void revalidateSalon(d.salonId); void revalidateTherapist(id);
    onToast('写真を保存しました（1枚目がトップ画像です）');
    return true;
  };

  const move = (i: number, dir: -1 | 1) => setImages((prev) => {
    const j = i + dir;
    if (j < 0 || j >= prev.length) return prev;
    const next = [...prev]; [next[i], next[j]] = [next[j], next[i]]; return next;
  });

  const onSaveSites = async () => {
    setSaving(true);
    const res = await saveConecfGirlTargets({ id, targets: sites });
    setSaving(false);
    onToast(res.ok ? '送り先を保存しました' : res.error);
  };

  // ★ 第414便: ベンリーと同じ並び（基本情報／コメント／各サイト項目／Q&A項目／画像）＋送り先サイト
  // ★ 第724便（カッキーさん）: コメント／各サイト項目／Q&A → サイトごと（フクエス／駅ちか／エステ魂）。★ そのサイトに反映するものが1タブにまとまる
  const TABS: Array<[Tab, string]> = [['basic', '基本情報'], ['fukues', 'フクエス'], ['ekichika', '駅ちか'], ['esutama', 'エステ魂'], ['diary', '写メ日記'], ['images', '画像'], ['sites', '送り先サイト']];
  const saveBtn = (onClick: () => void, label = '保存する') => (
    <div className="sticky bottom-0 rounded-b-xl bg-white/95 backdrop-blur border-t border-slate-200 px-4 py-3 flex items-center justify-end gap-3">
      {!enabled && <span className="text-[12.5px] text-amber-700">保存は、ホームで「コネックエフに切り替える」を押してから</span>}
      <button type="button" disabled={saving || !enabled} onClick={onClick}
        className="h-10 px-8 bg-indigo-600 hover:bg-indigo-700 text-white text-[14px] font-bold disabled:opacity-50">
        {saving ? '保存しています…' : label}
      </button>
    </div>
  );
  // ★ 第734便（カッキーさん）: 上の3ブロック（フクエス 自動更新／駅ちか・エステ魂 更新する）を消し、
  //   基本情報・画像のタブにも「保存」「保存して駅ちか・エステ魂へ更新」を付けた（★ GirlExtraTabs の saveBar と同じ形）。
  //   ★ 基本情報（年齢・サイズ）と写真は両サイトに関係するので両方へ。★ 写真が消える確認（第428便）はそのまま出る。
  const pushing = pushEk.busy || pushEs.busy;
  const saveAndPushBar = (onSave: () => Promise<boolean>, label = '保存') => {
    const onSaveAndPush = async () => {
      const ok = await onSave();
      if (!ok) return;
      // ★ 第1289便: 2サイトぶんの結果を1つのお知らせにまとめる（★ 駅ちかの結果が、直後のエステ魂のお知らせで上書きされていた）。
      //   ★ その店が送っていないサイトのことは言わない。出すものが無ければ「保存しました」のお知らせを残す。
      const a = await pushEk.onUpdate({ quiet: true, silent: true });
      const b = await pushEs.onUpdate({ quiet: true, silent: true });
      const msg = sitePushToast([a, b].filter((x): x is SitePushOutcome => x !== null));
      if (msg) onToast(msg);
    };
    return (
      <>
        {/* ★★ 第2121便（カッキーさん）: 各サイトの写真はコネックエフに合わせる。押す前の確認はやめ、いつもこの1行を出す */}
        <p className="px-4 pb-2 text-[12px] text-amber-700 leading-relaxed">保存して更新すると、各サイトの写真はコネックエフの写真に入れ替わります（サイトにだけある写真は消えます）。</p>
        {pushEk.removals && (
          <div className="px-4 pb-3">
            <PhotoRemoveConfirm items={pushEk.removals} busy={pushEk.busy}
              onRemove={() => void pushEk.send(true)} onKeep={() => void pushEk.send(false)} onCancel={() => pushEk.setRemovals(null)} />
          </div>
        )}
        {pushEs.removals && (
          <div className="px-4 pb-3">
            <PhotoRemoveConfirm site="エステ魂" items={pushEs.removals} busy={pushEs.busy}
              onRemove={() => void pushEs.send(true)} onKeep={() => void pushEs.send(false)} onCancel={() => pushEs.setRemovals(null)} />
          </div>
        )}
        <div className="sticky bottom-0 rounded-b-xl bg-white/95 backdrop-blur border-t border-slate-200 px-4 py-3 flex flex-wrap items-center justify-end gap-2.5">
          {!enabled && <span className="text-[12.5px] text-amber-700">保存は、ホームで「コネックエフに切り替える」を押してから</span>}
          <button type="button" disabled={saving || pushing || !enabled}
            onClick={() => void (async () => {
              const ok = await onSave();
              // ★ 第1505便: 登録直後（相手サイトに写真が無い）の子は、「保存」だけでも送る
              if (ok) { const extra = await autoPushFresh(images); if (extra) onToast(extra); }
            })()}
            className="h-10 min-w-[88px] px-5 border border-emerald-600 bg-white text-emerald-700 text-[13.5px] font-bold hover:bg-emerald-50 disabled:opacity-40">
            {saving ? '保存中…' : label}
          </button>
          <button type="button" disabled={saving || pushing || !enabled} onClick={() => void onSaveAndPush()}
            className="h-10 min-w-[88px] px-5 bg-emerald-600 hover:bg-emerald-700 text-white text-[13.5px] font-bold disabled:opacity-40">
            {saving ? '保存中…' : pushing ? '受け付けています…' : `${label}して各サイトへ更新`}
          </button>
        </div>
      </>
    );
  };

  return (
    <div className="space-y-3">
      {/* ★ 第1875便（カッキーさん「見た目を整理」）: 上に写真・名前・公開スイッチをまとめた見出し */}
      <Link href={href('/girls')} className="inline-block text-[13px] font-bold text-slate-500 hover:text-indigo-600">‹ セラピスト一覧へ</Link>
      <div className={`${CARD} flex items-center gap-3 px-4 py-3`}>
        <div className={`h-[64px] w-[48px] flex-none overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-200 ${form.isActive ? '' : 'opacity-60'}`}>
          {images[0]
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={images[0]} alt="" className="h-full w-full object-cover" />
            : <span className="grid h-full w-full place-items-center text-[10px] text-slate-400">写真なし</span>}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-bold text-slate-900">{form.name || '（名前なし）'}{form.isNewFace && <span className="ml-2 align-middle rounded bg-pink-500 px-1.5 py-px text-[10.5px] font-bold text-white">NEW</span>}</p>
          <p className="text-[12.5px] text-slate-500">{[form.age ? `${form.age}歳` : '', form.cup ? `${form.cup}カップ` : ''].filter(Boolean).join('・') || '年齢・カップ未入力'}</p>
        </div>
        <button type="button" role="switch" aria-checked={form.isActive} disabled={saving || !enabled} onClick={() => void onToggleActive()}
          title={form.isActive ? '押すと非公開にします' : '押すと公開にします'}
          className={`relative h-7 w-[84px] flex-none rounded-full text-[12px] font-bold text-white transition-colors disabled:opacity-50 ${form.isActive ? 'bg-emerald-500' : 'bg-slate-300'}`}>
          <span className={`absolute top-1/2 -translate-y-1/2 ${form.isActive ? 'left-2.5' : 'right-2.5'}`}>{form.isActive ? '公開中' : '非公開'}</span>
          <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow ${form.isActive ? 'right-0.5' : 'left-0.5'}`} />
        </button>
      </div>

      {/* ── 第1501便: 新規登録の直後の「次にやること」── */}
      {showNext && (
        <div className="border border-indigo-200 bg-indigo-50 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <p className="text-[15px] font-bold text-indigo-800">{form.name ? form.name + 'さんを登録しました。' : '登録しました。'}次にやること</p>
            <button type="button" onClick={() => setShowNext(false)} className="text-[13px] text-slate-500 hover:text-slate-700 whitespace-nowrap">閉じる ×</button>
          </div>
          <ol className="mt-2 space-y-1.5 text-[14px] text-slate-700 leading-relaxed list-decimal pl-5">
            <li>
              <b className="font-bold">写真・年齢・サイズを入れて「保存して各サイトへ更新」</b>
            </li>
            <li>
              <b className="font-bold">駅ちか・エステ魂へ登録</b> →
              <Link href={href('/girls/sync')} className="ml-1 font-bold text-indigo-700 underline underline-offset-4">登録状況一覧を開く ›</Link>
              <span className="block text-[13px] text-slate-500">同じ名前の方がいれば連携します。未登録だと出勤・写真・写メ日記が届きません。</span>
            </li>
            <li>
              <b className="font-bold">写メ日記を書いてもらうなら、本人をセラピストページに招待</b>（下の「リンク・QRで招待」）
              <span className="block text-[13px] text-slate-500">エステ魂へは、本人が「魂セラピスト」を始めていれば送れます（了承の登録は要りません）。</span>
            </li>
            <li>
              <b className="font-bold">出勤を入れる</b> →
              <Link href={href('/schedule')} className="ml-1 font-bold text-indigo-700 underline underline-offset-4">出勤スケジュールを開く ›</Link>
              <span className="block text-[13px] text-slate-500">自動更新が ON なら、各サイトへ30分以内に反映します。</span>
            </li>
          </ol>
        </div>
      )}

      {/* ★ 第734便: 上の3ブロック（フクエス 自動更新／駅ちか・エステ魂の「更新する」）は消した。
          ★ 更新は各タブの「保存して○○へ更新」から（★ 保存せずに更新だけ、は無くなった。どれかのタブで保存して更新すれば同じ） */}

      {/* ★ 第1875便: タブは丸いボタンの列（スマホは横にスクロール） */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-none">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)} aria-pressed={tab === k}
            className={`flex-none !rounded-full px-4 py-2 text-[13.5px] font-bold ring-1 transition-colors ${tab === k ? 'bg-indigo-600 text-white ring-indigo-600 shadow-sm' : 'bg-white text-slate-600 ring-slate-200 hover:bg-indigo-50 hover:text-indigo-700'}`}>
            {label}
          </button>
        ))}
      </div>

      {(tab === 'fukues' || tab === 'ekichika' || tab === 'esutama') && (
        <GirlExtraTab key={tab} tab={tab} id={id} salonId={d.salonId} enabled={enabled} onToast={onToast} imageCount={images.length} />
      )}

      {/* ★ 第731便: 写メ日記の転送先（マイページと同じ中身・1人1サイト1か所） */}
      {tab === 'diary' && <GirlDiaryTab id={id} salonId={d.salonId} onToast={onToast} />}

      {tab === 'basic' && (
        <div className={CARD}>
          <div className="px-4 py-2">
            <Field label="セラピスト名" badge="必須">
              {/* ★ 第764便（カッキーさん）: 左に1枚目の画像（トップ画像） */}
              <div className="flex items-start gap-3">
                <div className="w-[60px] h-[80px] flex-none rounded-lg bg-slate-100 ring-1 ring-slate-200 overflow-hidden grid place-items-center">
                  {images[0]
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={images[0]} alt="" className="w-full h-full object-cover" />
                    : <span className="text-[11px] text-slate-400">写真なし</span>}
                </div>
                <div className="flex-1 min-w-0">
                  <input className={INPUT} value={form.name} maxLength={CONECF_NAME_MAX} onChange={(e) => set('name', e.target.value)} />
                  <p className="text-[12px] text-slate-400 mt-1">{[...form.name].length}/{CONECF_NAME_MAX}文字。</p>
                  {/* ★★ 第450便（カッキーさん）: 名前だけは自動で送れないので、赤字で気づけるようにした */}
                  <p className="text-[12.5px] font-bold text-rose-600 mt-1">名前は各サイトへ送りません。変えたら各サイトの管理画面でも直してください。</p>
                  {/* ★★ 第1549便: 駅ちかは1枚目の写真が無いとプロフィールを保存しない。お店の既定画像があればそれを送るので、無いときだけ案内 */}
                  {images.length === 0 && !d.hasSalonPlaceholder && (
                    <p className="text-[12.5px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-3 py-2 mt-2 leading-relaxed">
                      写真がありません。駅ちかは写真が無いとプロフィールを保存しません。「画像」タブで写真を入れるか、
                      「<Link href={href('/girls/placeholder')} className="underline">セラピスト既定画像</Link>」を設定してください。
                    </p>
                  )}
                </div>
              </div>
            </Field>
            {/* ★★ 第444便（カッキーさん）: カタカナ・ひらがな・ローマ字の欄はやめた（★ どこにも送っておらず、使い道が無かった）。
                ★ 入っている値は消していない（★ 保存でも触らない）。★ 使うときが来たら戻す */}
            {/* ★ 第765便（カッキーさん）: 左に年齢（下に「新人に設定する」）・右に入店日 */}
            <FieldPair
              a={{ label: '年齢', children: (
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <input inputMode="numeric" className={`${INPUT} max-w-[100px]`} value={form.age} onChange={(e) => set('age', e.target.value)} />
                  <span className="text-[14px] text-slate-500">歳</span>
                </div>
                <label className="mt-2 flex w-fit items-center gap-1.5 text-[14px] text-slate-600">
                  <input type="checkbox" checked={form.isNewFace} onChange={(e) => set('isNewFace', e.target.checked)} className="accent-indigo-600" />
                  新人に設定する
                </label>
              </div>
              ) }}
              b={{ label: '入店日', children: (
                <input type="date" className={`${INPUT} max-w-[200px]`} value={form.joinedOn} onChange={(e) => set('joinedOn', e.target.value)} />
              ) }}
            />
            {/* ★★ 第445便（カッキーさん）: 生年月日・体重の欄はやめた（★ どこにも送っておらず、使い道が無かった）。
                ★ 「生年月日と連動させる」も一緒に外した（★ 生年月日が無いと動かないため）。★ 入っている値は消していない */}
            <Field label="3サイズ">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {([['bust', 'B'], ['waist', 'W'], ['hip', 'H'], ['height', 'T']] as const).map(([k, l]) => (
                  <label key={k} className="flex items-center gap-1.5">
                    <span className="text-[13px] font-bold text-slate-500 w-4">{l}</span>
                    <input inputMode="numeric" className={INPUT} value={form[k]} onChange={(e) => set(k, e.target.value)} />
                  </label>
                ))}
              </div>
            </Field>
            <FieldPair
              a={{ label: 'カップ', badge: '必須', children: (
              <select className={`${INPUT} max-w-[140px]`} value={form.cup} onChange={(e) => set('cup', e.target.value)}>
                <option value="">未選択</option>
                {CONECF_CUPS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              ) }}
              b={{ label: '血液型', children: (
              <select className={`${INPUT} max-w-[140px]`} value={form.bloodType} onChange={(e) => set('bloodType', e.target.value)}>
                <option value="">未選択</option>
                {CONECF_BLOOD_TYPES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              ) }}
            />
            {/* ★ 第868便（カッキーさん）: /cast（セラピスト本人のページ）へ連携するメールアドレス。★ 保存とは別に、その場で招待メールを送る */}
            <Field label="セラピストページ連携">
              <CastLinkField therapistId={id} salonId={d.salonId} onToast={onToast} autoOpenLink={autoInv} onAutoClosed={() => setAutoInv(false)} therapistName={form.name} viewHref={href(`/cast-view/${id}`)} />
            </Field>
            {/* ★★ 第446便（カッキーさん）: スタイル・タイプの欄はやめた（★ どこにも送っておらず、
                ★ 同じ役目のものが「各サイト項目」にサイトごとに在る）。★ 入っている値は消していない */}
          </div>
          {saveAndPushBar(onSaveBasic)}
        </div>
      )}

      {tab === 'images' && (
        <div className={CARD}>
          <div className="p-4 space-y-3">
            <p className="text-[13.5px] text-slate-500">最大{CONECF_MAX_IMAGES}枚。1枚目がトップ画像です。← → で順番を変えられます。</p>
            {/* ★ 第875便（カッキーさん）: サイトごとの入り方（フクエス／駅ちか／エステ魂）の3行は消した */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {Array.from({ length: Math.min(images.length + 1, CONECF_MAX_IMAGES) }).map((_, i) => {
                const url = images[i];
                return (
                  <div key={i} className="space-y-1.5">
                    <div className="aspect-[3/4] rounded-xl bg-slate-100 ring-1 ring-slate-200 overflow-hidden relative">
                      {url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={url} alt="" className="w-full h-full object-cover" />
                        : <span className="absolute inset-0 grid place-items-center text-[12px] text-slate-400">No.{i + 1}</span>}
                      {i === 0 && url && <span className="absolute top-1.5 left-1.5 rounded text-[11px] font-bold text-white bg-indigo-600 px-1.5 py-0.5 shadow">トップ</span>}
                    </div>
                    <label className="block rounded-lg text-center text-[12.5px] font-bold text-indigo-600 border border-indigo-200 bg-white py-1.5 cursor-pointer hover:bg-indigo-50">
                      {uploading === i ? 'アップロード中…' : url ? '差し替え' : '画像を選択'}
                      <input type="file" accept="image/*" className="hidden" disabled={uploading !== null} onChange={(e) => void onUpload(e, i)} />
                    </label>
                    {url && (
                      <div className="flex gap-1">
                        <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="flex-1 rounded-md text-[12px] border border-slate-200 bg-white py-1 hover:bg-slate-50 disabled:opacity-30">←</button>
                        <button type="button" onClick={() => move(i, 1)} disabled={i === images.length - 1} className="flex-1 rounded-md text-[12px] border border-slate-200 bg-white py-1 hover:bg-slate-50 disabled:opacity-30">→</button>
                        <button type="button" onClick={() => setImages((p) => p.filter((_, j) => j !== i))} className="flex-1 rounded-md text-[12px] border border-rose-200 bg-white py-1 text-rose-600 hover:bg-rose-50">削除</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {saveAndPushBar(onSaveImages, '写真を保存')}
        </div>
      )}

      {tab === 'sites' && (
        <div className={CARD}>
          <div className="p-4 space-y-3">
            <p className="text-[14px] text-slate-500 leading-relaxed">
              この方の出勤・今すぐ・写真を送るサイトを選びます。
              <span className="block text-[12.5px] text-slate-400 mt-1">
                外すと、そのサイトへ新しく送らなくなります（載っている内容は残ります）。写メ日記はこの設定とは別です。
              </span>
            </p>
            <ul className="overflow-hidden rounded-xl border border-slate-200 divide-y divide-slate-100">
              <li className="flex items-center gap-3 px-3 py-2.5">
                <input type="checkbox" checked disabled className="accent-indigo-600" />
                <b className="text-[15px] font-bold text-slate-700">フクエス</b>
                <span className="text-[12.5px] text-slate-400">{FUKUES_TARGET_NOTE}</span>
              </li>
              {sites.map((s, i) => (
                <li key={s.provider + '#' + s.slot} className="flex items-center gap-3 px-3 py-2.5">
                  <input type="checkbox" checked={s.enabled} className="accent-indigo-600"
                    onChange={(e) => setSites((p) => p.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)))} />
                  <b className="text-[15px] font-bold text-slate-700">{s.label}</b>
                </li>
              ))}
            </ul>
            {sites.length === 0 && (
              <p className="text-[13.5px] text-slate-500">
                ID・パスワードを登録したサイトがまだありません。<Link href={href('/sites')} className="font-bold text-indigo-600 underline">ID・パスワード登録</Link>
              </p>
            )}
          </div>
          {sites.length > 0 && saveBtn(() => void onSaveSites(), '送り先を保存する')}
        </div>
      )}

      {/* ★★ 第432便: 退店した女性の削除 */}
      <DeleteGirlPanel id={id} enabled={enabled} onToast={onToast} />
    </div>
  );
}

export default function ConecfGirlEditPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params?.id);
  // ★ 第766便: ?tab=diary などで開くタブを指定（写メ日記転送の「入力する」から写メ日記タブへ）
  const sp = useSearchParams();
  const qt = sp?.get('tab') ?? '';
  const initialTab: Tab = (['basic', 'fukues', 'ekichika', 'esutama', 'diary', 'images', 'sites'] as const).find((t) => t === qt) ?? 'basic';
  // ★ 第889便: 新規登録の直後（?invite=1）は「リンク・QRで招待」の小窓を開く。★ 開き直し（再読み込み）で出ないよう、URL からは消す
  const [autoInvite] = useState(() => sp?.get('invite') === '1');
  useEffect(() => {
    if (!autoInvite) return;
    const u = new URL(window.location.href);
    u.searchParams.delete('invite');
    window.history.replaceState(null, '', u.toString());
  }, [autoInvite]);
  const { toast, showToast } = useToast();
  return (
    <ConecfShell current="girls" title="セラピストプロフィール編集" toast={toast}>
      {(a) => (Number.isInteger(id) && id > 0 ? <EditBody id={id} enabled={!!a.enabledAt} onToast={showToast} initialTab={initialTab} autoInvite={autoInvite} /> : <p className="text-slate-500">セラピストの指定が正しくありません。</p>)}
    </ConecfShell>
  );
}
