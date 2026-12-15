'use client';

// ★★ 第428便: 「更新する」で駅ちかから写真が消えるときの確認（女性の編集・まとめて更新の両方）。
//   ★ 消える枠 ＝ 前にコネックエフから送った写真で、いまコネックエフに無い枠（画像1は駅ちかで消せないので出ない）。
//   ★ 「消して更新」／「消さずに更新」（写真は消さず、ほかは送る）／「やめる」。

export type PhotoRemoval = { id: number; name: string; slots: number[] };

export function PhotoRemoveConfirm({ items, busy, onRemove, onKeep, onCancel, site = '駅ちか' }: {
  items: PhotoRemoval[]; busy: boolean; site?: string; onRemove: () => void; onKeep: () => void; onCancel: () => void;
}) {
  const total = items.reduce((a, x) => a + x.slots.length, 0);
  return (
    <div className="bg-white border border-amber-300 p-4 space-y-3 text-[14px] text-[#212121]">
      <p className="font-bold text-amber-800">{site}から写真が {total} 枚消えます</p>
      <ul className="text-[13px] text-slate-600 leading-relaxed list-disc pl-5">
        {/* ★ 第1289便: 2枠ある店では同じ方が枠ごとに並ぶ（名前に「（枠2）」が付く）ので、key は並び順も足す */}
        {items.map((x, i) => (
          <li key={`${x.id}-${i}`}>{x.name}さん：画像{x.slots.join('・')}</li>
        ))}
      </ul>
      {/* ★ 第2120便: エステ魂は「エステ魂にだけある写真」もここに出る。並べ替えができないので、消さないと写真は更新されない */}
      <p className="text-[12px] text-slate-500">
        {site === 'エステ魂'
          ? 'コネックエフに無い写真です（減らした写真・エステ魂にだけある写真）。エステ魂は並べ替えができないため、消さないと写真は更新されません。消した写真は元に戻せません。'
          : `コネックエフで減らした写真です。${site}で消した写真は元に戻せません。`}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onCancel} disabled={busy} className="h-8 px-4 rounded bg-black/[0.07] text-[12px]">やめる</button>
        <button type="button" onClick={onKeep} disabled={busy} className="h-8 px-4 rounded border border-[#218925] text-[#218925] text-[12px] disabled:opacity-40">写真は消さずに更新</button>
        <button type="button" onClick={onRemove} disabled={busy} className="h-8 px-4 rounded bg-[#c62828] text-white text-[12px] disabled:opacity-40">消して更新</button>
      </div>
    </div>
  );
}
