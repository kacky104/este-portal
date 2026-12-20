'use client';

import Link from 'next/link';
import { JobApplications } from '@/app/mypage/JobApplications';
import { useJobsGate } from '../useJobsGate';
import { useMyJob } from '../useMyJob';
import { WorkShell } from '../WorkShell';
import { useToast } from '@/app/components/useToast';
import { keptStaffSalon } from '../../MypageStaffBar';

// 応募（第220便）。★ 旧「求人」タブの応募一覧をそのまま1画面にした。
// ★ 求人が未作成のときは、応募が来ようがないので、作る場所を案内する（真っ白にしない）。

export default function WorkApplicationsPage() {
  const { decision, salon, loadError } = useJobsGate();
  const { toast } = useToast();
  const salonId = salon ? salon.id : null;
  const { job, loading, loadError: jobError } = useMyJob(salonId);

  return (
    <WorkShell
      decision={decision}
      loadError={loadError}
      salonName={salon?.name ?? null}
      salonId={salonId}
      title="応募"
      lead="求人ページの「WEBで応募する」から届いた応募です。連絡したら「連絡済みにする」を押してください。"
      current="applications"
      toast={toast}
    >
      {salonId != null && keptStaffSalon() !== null ? (
        // ★ 第2147便: サーバー（getJobApplications）でも断っている
        <div className="bg-white border border-slate-200 shadow-sm p-5">
          <p className="text-[14px] text-slate-500">応募した方の情報は、運営スタッフには表示しません。</p>
        </div>
      ) : loading ? (
        <div className="bg-white border border-slate-200 shadow-sm p-5">
          <p className="text-[14px] text-slate-400">読み込み中です…</p>
        </div>
      ) : jobError ? (
        <div className="bg-white border border-rose-200 shadow-sm p-5">
          <p className="text-[14px] text-rose-600">求人情報の取得に失敗しました：{jobError}</p>
        </div>
      ) : !job || salonId == null ? (
        <div className="bg-white border border-slate-200 shadow-sm p-5">
          <p className="text-[14px] text-slate-500 leading-relaxed">
            まだ求人がありません。応募はここに届きます。
          </p>
          <Link
            href="/mypage/jobs/edit"
            className="mt-3 inline-block px-5 py-2.5 text-white font-bold text-[13.5px] shadow-sm hover:opacity-90 transition-opacity"
            style={{ background: 'linear-gradient(95deg,#10B981,#84CC16)' }}
          >
            求人をつくる →
          </Link>
        </div>
      ) : (
        <JobApplications salonId={salonId} />
      )}
    </WorkShell>
  );
}
