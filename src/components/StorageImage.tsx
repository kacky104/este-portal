import Image from 'next/image';

// 第2214便（2026-12-31）: Supabase Storage の写真を、表示の大きさに合わせて小さくして出す（next/image）。
// ★ DiaryThumb（第1123便・写メ日記の一覧）と同じ考え方を、ほかの場所でも使えるようにしたもの。
// ★ next.config.ts の remotePatterns にあるのは Supabase Storage の公開 URL だけ。
//   それ以外の URL（古い外部画像など）は今までどおり <img>（変換できない場所を next/image に渡して落とさない）。
// ★ 見た目（object-cover・角丸・hover など）は呼び出し側の className のまま。
// ★ 使い方は2通り:
//   ・fill … 親が position: relative で大きさを決めているとき（className に w-full h-full object-cover など）
//   ・width/height … 大きさが決まっているとき。高さを写真なりにしたいときは className に h-auto を付ける
//     （width/height は読み込み前の場所取りにだけ使われ、読み込んだあとは写真の縦横比になる）
// ★ sizes は「画面でどのくらいの幅になるか」。大きすぎる画像を取らないために必ず渡す。

const STORAGE_PUBLIC_PREFIX = 'https://efjrpanojfahqjwqpagg.supabase.co/storage/v1/object/public/';

type Common = { src: string; alt: string; className?: string; sizes: string; loading?: 'lazy' | 'eager' };
type Props = Common & ({ fill: true } | { fill?: false; width: number; height: number });

export function StorageImage(p: Props) {
  if (p.src.startsWith(STORAGE_PUBLIC_PREFIX)) {
    if (p.fill) return <Image src={p.src} alt={p.alt} fill sizes={p.sizes} loading={p.loading} className={p.className} />;
    return <Image src={p.src} alt={p.alt} width={p.width} height={p.height} sizes={p.sizes} loading={p.loading} className={p.className} />;
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={p.src} alt={p.alt} loading={p.loading ?? 'lazy'} decoding="async" className={p.fill ? `absolute inset-0 ${p.className ?? ''}` : p.className} />;
}
