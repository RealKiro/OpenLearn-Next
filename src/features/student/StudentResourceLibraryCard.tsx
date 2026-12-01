import { ArrowRight, Globe } from 'lucide-react';

export interface StudentResourceLibraryCardProps {
  lang: 'zh' | 'en';
  onOpen?: () => void;
  hideGuidance?: boolean;
}

/** 学生首页的「系统资源库」入口卡片：与学情概览看板共用 DashboardWidgetCard 外壳。 */
export function StudentResourceLibraryCard({ lang, onOpen, hideGuidance = false }: StudentResourceLibraryCardProps) {
  const zh = lang === 'zh';
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 py-2 text-center">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
        <Globe size={20} aria-hidden="true" />
      </span>
      {!hideGuidance && (
        <p className="text-2xs leading-snug text-slate-500">
          {zh ? '浏览平台提供的课件、素材与教学资源' : 'Browse courseware, materials and teaching resources'}
        </p>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
      >
        {zh ? '打开系统资源库' : 'Open resource library'}
        <ArrowRight size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
