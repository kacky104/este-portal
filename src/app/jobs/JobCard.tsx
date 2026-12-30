import { CardLink } from '@/components/CardLink';
import { areaLabel } from '@/app/lib/areaLabel';
import { featureLabel, featureTagColor, isNewJob, pickOnePerFeatureCategory, type JobListItem } from '@/app/lib/jobs';

// 求人一覧カード（/jobs と /jobs/tag/[slug] で共用）。サーバーコンポーネント。
// ★ 第957便: 特徴タグはバナーカードと同じく【各カテゴリーから1つずつ】（最大4個）＋「+n」。

// reserveTopRight: カード右上に別要素（保存解除ボタン等）を重ねる呼び出し向けに、タイトル右へ余白を確保。
// 既定 false＝/jobs・/jobs/tag は従来どおり余白なしで不変。
export function JobCard({ job, reserveTopRight = false }: { job: JobListItem; reserveTopRight?: boolean }) {
  const shown = pickOnePerFeatureCategory(job.features);
  const overflow = job.features.length - shown.length;
  // 掲載開始から14日以内なら店名横に控えめな NEW バッジ（判定はサーバー側・ISR生成時）。
  const isNew = isNewJob(job);

  return (
    <CardLink
      href={`/jobs/${job.id}`}
      className="block rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm hover:border-emerald-300 hover:shadow-md transition-all"
    >
      {/* 求人タイトル */}
      <h2 className={`font-bold text-slate-900 leading-snug break-words${reserveTopRight ? ' pr-9' : ''}`}>{job.title}</h2>

      {/* 店名＋エリア（新着は店名の直前に控えめな NEW ピルバッジ） */}
      <p className="text-xs text-slate-500 mt-1.5 flex items-center gap-1.5 flex-wrap">
        {isNew && (
          <span
            className="inline-flex items-center text-[9px] font-extrabold leading-none tracking-wide text-white px-1.5 py-0.5 rounded-full flex-shrink-0"
            style={{ background: 'linear-gradient(95deg,#10B981,#84CC16)' }}
          >
            NEW
          </span>
        )}
        <span className="font-medium text-slate-600 break-words">{job.salon.name}</span>
        {job.salon.area && (
          <span className="inline-flex items-center gap-0.5 text-slate-400">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0118 0z" /><circle cx="12" cy="10" r="3" />
            </svg>
            {areaLabel(job.salon.area)}{job.salon.area2 && job.salon.area2 !== job.salon.area ? `／${areaLabel(job.salon.area2)}` : ''}
          </span>
        )}
      </p>

      {/* 給与 */}
      {job.salaryText && (
        <p className="text-sm font-bold mt-2 break-words" style={{ color: '#059669' }}>{job.salaryText}</p>
      )}

      {/* 特徴タグ（各カテゴリーから1つずつ・最大4個＋「+n」） */}
      {job.features.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2.5">
          {shown.map((slug) => {
            // ★ 第933便: カテゴリー別の色・角だけ丸い長方形（詳細ページと同じ）
            const c = featureTagColor(slug);
            return (
              <span key={slug} className="text-[10px] font-bold px-2 py-0.5 rounded border" style={{ color: c.text, borderColor: c.border, backgroundColor: c.bg }}>
                {featureLabel(slug)}
              </span>
            );
          })}
          {overflow > 0 && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded border border-slate-200 text-slate-400">
              +{overflow}
            </span>
          )}
        </div>
      )}
    </CardLink>
  );
}
