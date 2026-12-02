import { useEffect, useState } from 'react';
import { listFromEnvelope } from '../../utils/listEnvelope.js';
import { useAppStore } from '../../store/appStore';
import { getSocketInstance } from '../../services/socket-service';

/** 与 `GET /api/courseware/scores/view` 的 UnifiedCoursewareScoreRow 对齐。 */
export interface CoursewareScoreRow {
  coursewareUuid: string;
  coursewareName: string;
  studentId: string;
  studentName: string;
  lessonId: string | null;
  score: number | null;
  completion: number | null;
  maxScore: number | null;
  status: string;
  source: 'learning-surface' | 'courseware-attempt';
  hasSurfaceAttempt: boolean;
  updatedAt: number;
}

const PLACEHOLDER_STUDENT_IDS = new Set(['guest', 'teacher', 'teacher_preview']);
const SUBMITTED_STATUSES = new Set(['completed', 'submitted', 'finished', 'graded']);
const REFRESH_INTERVAL_MS = 5000;
/** 浮层一次渲染的榜单行数：名次仍按全量数据算，只分批展示以控住 DOM 规模。 */
const PAGE_ROWS = 50;

/** 名次：按分数降序，同分并列（88/88/70 → 1/1/3）；未评分不参与排名。 */
export function computeAttemptRanks(rows: CoursewareScoreRow[]): Map<string, number> {
  const scored = rows
    .filter((row) => typeof row.score === 'number')
    .slice()
    .sort((a, b) => (b.score as number) - (a.score as number));
  const ranks = new Map<string, number>();
  let rank = 0;
  let prevScore: number | null = null;
  scored.forEach((row, index) => {
    const score = row.score as number;
    if (prevScore === null || score < prevScore) {
      rank = index + 1;
      prevScore = score;
    }
    ranks.set(row.studentId, rank);
  });
  return ranks;
}

export function sortAttemptsByRank(rows: CoursewareScoreRow[], ranks: Map<string, number>): CoursewareScoreRow[] {
  return rows.slice().sort((a, b) => {
    const ra = ranks.get(a.studentId) ?? Number.MAX_SAFE_INTEGER;
    const rb = ranks.get(b.studentId) ?? Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return (a.studentName || a.studentId).localeCompare(b.studentName || b.studentId, 'zh-Hans-CN');
  });
}

/**
 * 白板课件 / 学习面的实时成绩浮层。
 *
 * 从已删除的 `HtmlAppletFrame` 迁出：只负责拉取某个课件的成绩并展示榜单，
 * 沙箱与内容渲染由 `CoursewareHost` / `LearningSurfaceHost` 承担。
 *
 * 数据源是 courseware_attempt + learning_surface_attempts 的**统一只读视图**：
 * Surface 有分时以 Surface 为准，旧链路成绩作为回退。Surface attempt 尚无独立
 * socket 事件，故面板展开时额外做低频轮询兜底。
 */
export function CoursewareScoresOverlay({
  coursewareUuid,
  myStudentId: myStudentIdProp,
}: {
  coursewareUuid: string;
  /** 覆盖当前学生 id（测试与嵌入方显式传入；不传时从会话读取）。 */
  myStudentId?: string | null;
}) {
  const session = useAppStore((s) => s.session);
  const [rows, setRows] = useState<CoursewareScoreRow[]>([]);
  const [showScores, setShowScores] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_ROWS);

  useEffect(() => {
    if (!coursewareUuid) return;
    let cancelled = false;
    const fetchScores = () => {
      fetch(`/api/courseware/scores/view?coursewareUuid=${encodeURIComponent(coursewareUuid)}&pageSize=all`)
        .then((r) => (r.ok ? r.json() : { data: [] }))
        .then((body: unknown) => {
          if (cancelled) return;
          setRows(listFromEnvelope<CoursewareScoreRow>(body));
          setVisibleCount(PAGE_ROWS);
        })
        .catch(() => {});
    };

    fetchScores();

    let socket: ReturnType<typeof getSocketInstance> | null = null;
    try {
      socket = getSocketInstance();
      socket?.on('courseware-attempt-updated', fetchScores);
    } catch {
      // socket 不可用时由轮询兜底
    }
    const timer = showScores ? setInterval(fetchScores, REFRESH_INTERVAL_MS) : null;

    return () => {
      cancelled = true;
      if (socket) socket.off('courseware-attempt-updated', fetchScores);
      if (timer) clearInterval(timer);
    };
  }, [coursewareUuid, showScores]);

  const submittedRows = rows.filter((row) => SUBMITTED_STATUSES.has(row.status));
  const scoredRows = submittedRows.filter((row) => typeof row.score === 'number');
  const avgScore =
    scoredRows.length > 0 ? scoredRows.reduce((sum, row) => sum + (row.score || 0), 0) / scoredRows.length : null;
  const passScore = 60;

  const myStudentId =
    myStudentIdProp !== undefined
      ? myStudentIdProp
      : session?.role === 'student'
        ? session.studentId || session.userId || null
        : null;
  const ranks = computeAttemptRanks(rows);
  const leaderboardRows = submittedRows.filter(
    (row) => !PLACEHOLDER_STUDENT_IDS.has(row.studentId) || row.studentId === myStudentId,
  );
  const orderedRows = sortAttemptsByRank(leaderboardRows, ranks);
  const myAttempt = myStudentId ? (leaderboardRows.find((row) => row.studentId === myStudentId) ?? null) : null;
  const myRank = myStudentId ? (ranks.get(myStudentId) ?? null) : null;
  const rankedCount = ranks.size;

  if (rows.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setShowScores((v) => !v)}
        data-testid="courseware-scores-toggle"
        className="absolute top-2 right-2 z-[60] px-3 py-1.5 bg-white/95 backdrop-blur-sm rounded-lg shadow-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-white transition-colors"
      >
        {showScores ? '隐藏成绩' : `查看成绩 (${orderedRows.length})`}
      </button>

      {showScores && (
        <div
          data-testid="courseware-scores-panel"
          className="absolute top-12 right-2 z-[60] w-72 max-h-96 overflow-auto bg-white/95 backdrop-blur-sm rounded-xl shadow-lg border border-gray-200 p-3"
        >
          <div className="text-xs text-gray-400 mb-2 flex items-center justify-between">
            <span>
              {orderedRows.length} 人已提交
              {avgScore !== null && ` · 均分 ${avgScore.toFixed(1)}`}
            </span>
          </div>

          {myStudentId && (
            <div
              data-testid="courseware-my-score"
              className="text-xs text-blue-700 bg-blue-50 border border-blue-100 rounded-lg px-2 py-1.5 mb-2"
            >
              {myAttempt
                ? `我的成绩 ${typeof myAttempt.score === 'number' ? myAttempt.score : '—'}${
                    myRank !== null ? ` · 全班第 ${myRank}/${rankedCount} 名` : ''
                  }`
                : '我还没有提交'}
            </div>
          )}

          {orderedRows.length === 0 ? (
            <div className="text-xs text-gray-400 text-center py-4">暂无提交</div>
          ) : (
            <div className="space-y-1.5">
              {orderedRows.slice(0, visibleCount).map((row) => {
                const scoreNum = typeof row.score === 'number' ? row.score : null;
                const completionPct = typeof row.completion === 'number' ? Math.round(row.completion * 100) : null;
                const rank = ranks.get(row.studentId);
                const isSelf = !!myStudentId && row.studentId === myStudentId;
                return (
                  <div
                    key={row.studentId}
                    className={`flex items-center justify-between gap-2 text-xs rounded-md px-1.5 py-1 ${
                      isSelf ? 'bg-blue-50 ring-1 ring-blue-200' : ''
                    }`}
                    data-testid={`courseware-attempt-row-${row.studentId}`}
                  >
                    <span className="w-4 shrink-0 text-right font-mono text-gray-400">{rank ?? '-'}</span>
                    <span className="font-medium text-gray-700 truncate flex-1">
                      {row.studentName || row.studentId}
                      {isSelf && <span className="ml-1 font-normal text-blue-600">（我）</span>}
                    </span>
                    <span
                      className={`font-mono font-bold ${
                        scoreNum !== null && scoreNum >= passScore ? 'text-green-600' : 'text-red-500'
                      }`}
                    >
                      {scoreNum !== null ? scoreNum : '-'}
                      {completionPct !== null && (
                        <span className="ml-1 text-gray-400 font-normal">{completionPct}%</span>
                      )}
                    </span>
                  </div>
                );
              })}
              {orderedRows.length > visibleCount && (
                <button
                  type="button"
                  data-testid="courseware-scores-load-more"
                  onClick={() => setVisibleCount((count) => count + PAGE_ROWS)}
                  className="w-full py-1 text-xs text-primary-theme hover:underline"
                >
                  加载更多（剩余 {orderedRows.length - visibleCount} 人）
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
