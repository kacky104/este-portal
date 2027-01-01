import Image from 'next/image';
import { CardLink } from '@/components/CardLink';
import { areaLabel } from '@/app/lib/areaLabel';
import { featureLabel, featureTagColor, pickOnePerFeatureCategory, type JobListItem } from '@/app/lib/jobs';

// ★ 第2258便: フクエスワーク全国版の見本の求人カード。今の JobCard は文字だけで都道府県が出ないので、写真と都道府県の印を付けた別の部品にした。
//   スマホは縦に長くなりすぎるので写真を左・文字を右、sm 以上は写真を上に。
export function ZenkokuJobCard({ job, pref }: { job: JobListItem; pref: string }) {
  const image = job.heroImageUrls[0];
  return (
    <CardLink href={`/jobs/${job.id}`} className="group flex h-full border sm:flex-col border-slate-200 bg-white transition hover:border-emerald-400">
      <span className="relative block w-[40%] flex-shrink-0 overflow-hidden sm:aspect-video sm:w-full bg-emerald-50">
        {image ? (
          <Image src={image} alt="" fill sizes="(max-width: 639px) 40vw, (max-width: 1023px) 50vw, 330px" className="object-cover transition group-hover:brightness-95" />
        ) : (
          <span className="flex h-full items-center justify-center">
            <Image src="/logo-fukuwork.png" alt="" width={96} height={96} className="h-12 w-12 object-contain" />
          </span>
        )}
        <span className="absolute left-0 top-0 bg-emerald-700 px-2 py-1 text-[11px] font-bold leading-none text-white">{pref}</span>
      </span>
      <span className="flex min-h-[108px] min-w-0 flex-1 flex-col px-2.5 py-2.5 sm:px-3 sm:py-3">
        <span className="text-sm font-bold leading-snug line-clamp-2 break-words">{job.title}</span>
        <span className="mt-1 truncate text-[11px] sm:mt-1.5 sm:text-xs text-slate-600">
          {job.salon.name}{job.salon.area ? `（${areaLabel(job.salon.area)}）` : ''}
        </span>
        {job.salaryText && <span className="mt-1 text-[13px] font-bold text-emerald-700 sm:mt-2 sm:text-sm line-clamp-2 break-words">{job.salaryText}</span>}
        {job.features.length > 0 && (
          <span className="mt-auto flex flex-wrap gap-1 pt-2 sm:pt-2.5">
            {pickOnePerFeatureCategory(job.features).map((slug) => {
              const c = featureTagColor(slug);
              return (
                <span key={slug} className="border px-1.5 py-0.5 text-[10px] font-bold" style={{ color: c.text, borderColor: c.border, backgroundColor: c.bg }}>
                  {featureLabel(slug)}
                </span>
              );
            })}
          </span>
        )}
      </span>
    </CardLink>
  );
}
