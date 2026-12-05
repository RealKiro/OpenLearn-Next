import React, { useEffect, useId, useState } from 'react';
import { Lock } from 'lucide-react';
import { getLesson, updateLessonDefaultLockMode } from '../../services/lessonService';

/**
 * 本节课「学生进入默认锁定」（Issue IL0P8P）。
 *
 * 只作用于当前课节：学生进入本节课时按这里的设置进入锁定态，
 * 已在课内的学生不受影响（需要立即锁全班请用课堂工具的「专注锁定」）。
 * 设置存放在 `lessons.default_lock_mode`，由教师手动保存。
 */

type LessonDefaultLockMode = 'none' | 'full' | 'navigation';

const MODES: { value: LessonDefaultLockMode; zh: string; en: string; descZh: string; descEn: string }[] = [
  {
    value: 'none',
    zh: '不锁定（默认）',
    en: 'Unlocked (default)',
    descZh: '学生进入后可以自由切换页面。',
    descEn: 'Students can switch views freely after entering.',
  },
  {
    value: 'full',
    zh: '专注锁定',
    en: 'Focus lock',
    descZh: '学生进入后停留在本课节，白板只读跟随。',
    descEn: 'Students stay on this lesson with a read-only whiteboard.',
  },
  {
    value: 'navigation',
    zh: '仅导航锁定',
    en: 'Navigation lock',
    descZh: '学生不能切走页面，但可以正常作答交互。',
    descEn: 'Students cannot leave the page but can still answer and interact.',
  },
];

function normalizeMode(raw: unknown): LessonDefaultLockMode {
  return raw === 'full' || raw === 'navigation' ? raw : 'none';
}

export function LessonDefaultLockSetting({ lessonId, lang = 'zh' }: { lessonId?: string | null; lang?: 'zh' | 'en' }) {
  const zh = lang === 'zh';
  const name = useId();
  const hintId = useId();
  const statusId = useId();

  const [mode, setMode] = useState<LessonDefaultLockMode>('none');
  const [savedMode, setSavedMode] = useState<LessonDefaultLockMode>('none');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!lessonId) {
      setMode('none');
      setSavedMode('none');
      setStatus(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void getLesson(lessonId)
      .then(({ ok, data }) => {
        if (cancelled) return;
        const next = ok ? normalizeMode(data?.default_lock_mode) : 'none';
        setMode(next);
        setSavedMode(next);
        setStatus(null);
      })
      .catch(() => {
        if (!cancelled) {
          setMode('none');
          setSavedMode('none');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [lessonId]);

  if (!lessonId) return null;

  const dirty = mode !== savedMode;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || loading || !dirty) return;
    setSaving(true);
    setStatus(null);
    let res: Awaited<ReturnType<typeof updateLessonDefaultLockMode>>;
    try {
      res = await updateLessonDefaultLockMode(lessonId, mode);
    } catch {
      res = { ok: false, data: {} };
    }
    setSaving(false);
    if (res.ok) {
      setSavedMode(mode);
      setStatus({
        type: 'ok',
        text: zh ? '已保存，对之后进入本课的学生生效。' : 'Saved. Applies to students entering later.',
      });
    } else {
      const message = typeof res.data?.error === 'string' ? res.data.error : null;
      setStatus({
        type: 'err',
        text: message || (zh ? '保存失败，请稍后重试。' : 'Save failed, please try again.'),
      });
    }
  };

  return (
    <form
      data-testid="lesson-default-lock-setting"
      onSubmit={handleSubmit}
      className="rounded-xl border border-theme bg-surface p-3 space-y-2.5"
    >
      <fieldset aria-describedby={hintId} className="min-w-0 space-y-2">
        <legend className="text-xs font-bold text-main flex items-center gap-1.5">
          <Lock size={13} className="text-primary-theme" />
          {zh ? '学生进入本课的默认锁定' : 'Default lock when students enter'}
        </legend>
        <p id={hintId} className="text-xs text-muted leading-relaxed">
          {zh
            ? '只影响本节课：学生进入时按此状态进入。已在课内的学生不受影响，需要立即锁定请用「专注锁定」。'
            : 'Applies to this lesson only: students enter with this state. Students already in class are unaffected; use Focus lock to lock everyone now.'}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {MODES.map((item) => {
            const checked = mode === item.value;
            return (
              <label
                key={item.value}
                className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs cursor-pointer transition-colors ${
                  checked ? 'border-primary-theme bg-primary-theme/5' : 'border-theme hover:bg-surface-secondary'
                }`}
              >
                <input
                  type="radio"
                  name={name}
                  value={item.value}
                  checked={checked}
                  disabled={loading || saving}
                  onChange={() => setMode(item.value)}
                  className="mt-0.5 accent-indigo-600 cursor-pointer"
                />
                <span className="min-w-0">
                  <span className="block font-semibold text-main">{zh ? item.zh : item.en}</span>
                  <span className="block text-muted mt-0.5 leading-relaxed">{zh ? item.descZh : item.descEn}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div id={statusId} className="min-w-0 text-xs" aria-live="polite">
          {status && (
            <span
              role={status.type === 'err' ? 'alert' : 'status'}
              className={
                status.type === 'err' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
              }
            >
              {status.text}
            </span>
          )}
        </div>
        <button
          type="submit"
          disabled={saving || loading || !dirty}
          className="px-3 py-1.5 rounded-lg bg-primary-theme text-white text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
        >
          {saving ? (zh ? '保存中…' : 'Saving…') : zh ? '保存锁定设置' : 'Save lock setting'}
        </button>
      </div>
    </form>
  );
}
