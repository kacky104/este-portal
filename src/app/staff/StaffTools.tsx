'use client';

// /staff の求人・書類・画像（第2149便）。★ 中身は /admin・/moderation と同じ部品。許可は actions と DB（RLS）が見る。
import AdminJobsManager from '@/app/components/AdminJobsManager';
import AdminDocumentsManager from '@/app/components/AdminDocumentsManager';
import AdminImagesManager from '@/app/components/AdminImagesManager';
import { useToast } from '@/app/components/useToast';

export function StaffTools({ kind }: { kind: 'jobs' | 'docs' | 'images' }) {
  const { toast, showToast } = useToast();
  return (
    <>
      {toast && <div className="fixed left-1/2 top-4 z-50 -translate-x-1/2 rounded-2xl border border-pink-200 bg-white px-6 py-3 text-sm font-bold text-pink-600 shadow-lg">{toast}</div>}
      {kind === 'jobs' ? <AdminJobsManager onToast={showToast} /> : kind === 'docs' ? <AdminDocumentsManager onToast={showToast} /> : <AdminImagesManager onToast={showToast} />}
    </>
  );
}
