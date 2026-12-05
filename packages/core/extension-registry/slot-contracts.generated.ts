/**
 * AUTO-GENERATED — 不要手改。
 *
 * 由 `node scripts/generate-slot-contracts.mjs` 从 `src/plugin-host/types.ts` 生成，
 * 校验：`node scripts/generate-slot-contracts.mjs --check`（已接入 audit-tools/run.sh）。
 *
 * 来源注释约定：`/** Props passed to <slot> extensions ... *\/`。
 * 无该注释的槽位不在此表中，目录 API 会返回 `props: null`。
 */

export interface SlotPropFieldContract {
  name: string;
  type: string;
  optional: boolean;
  description?: string;
}

export interface SlotPropsContract {
  propsType: string;
  extends?: string[];
  fields: SlotPropFieldContract[];
}

/** 槽位总数（`ExtensionSlot` 联合类型成员数，用于目录 API 的自描述）。 */
export const SLOT_TOTAL = 189;

/** 有 props 契约的槽位数。 */
export const SLOT_WITH_PROPS_CONTRACT = 93;

export const SLOT_PROPS_CONTRACTS: Readonly<Record<string, SlotPropsContract>> = {
  'admin.dashboard.card': {
    propsType: 'AdminDashboardCardSlotProps',
    fields: [
      {
        name: 'sqliteStats',
        type: '{\n    status: string;\n    type: string;\n    pageSize: number;\n    pageCount: number;\n    diskUsageBytes: number;\n    diskUsageFriendly: string;\n  } | null',
        optional: true,
      },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'admin.user.action': {
    propsType: 'AdminUserActionSlotProps',
    fields: [
      { name: 'users', type: 'any[]', optional: true },
      { name: 'filteredUsers', type: 'any[]', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'onRefresh', type: '() => void', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'ai_sidebar.tab': {
    propsType: 'AiSidebarTabSlotProps',
    fields: [
      { name: 'renderType', type: "'button' | 'panel'", optional: true },
      {
        name: 'activeTab',
        type: 'string',
        optional: true,
        description: '当前激活的 tab 值（插件 tab 形态为 `plugin:{pluginId}/{extId}`）',
      },
      { name: 'setActiveTab', type: '(tab: string) => void', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assessment.attempt.question.addon': {
    propsType: 'AssessmentAttemptQuestionAddonProps',
    fields: [
      { name: 'assignmentId', type: 'string', optional: false },
      { name: 'attemptId', type: 'string', optional: false },
      { name: 'itemId', type: 'string', optional: false },
      { name: 'itemType', type: 'string', optional: false },
      { name: 'index', type: 'number', optional: false },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'assessment.attempt.toolbar': {
    propsType: 'AssessmentAttemptToolbarSlotProps',
    fields: [
      { name: 'assignmentId', type: 'string', optional: false },
      { name: 'attemptId', type: 'string', optional: false },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assessment.bank.filter': {
    propsType: 'AssessmentBankFilterSlotProps',
    fields: [
      {
        name: 'activeFilters',
        type: '{\n    type?: string;\n    tags?: string[];\n    difficultyMin?: number;\n    difficultyMax?: number;\n  }',
        optional: false,
      },
      { name: 'lang', type: 'string', optional: true },
      { name: 'onChange', type: '(patch: Record<string, unknown>) => void', optional: true },
    ],
  },
  'assessment.bank.import.source': {
    propsType: 'AssessmentBankImportSourceSlotProps',
    fields: [
      { name: 'lang', type: 'string', optional: true },
      {
        name: 'refresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主列表重载入口：批量导入/AI 生成完成后调用。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assessment.bank.item.action': {
    propsType: 'AssessmentBankItemActionSlotProps',
    fields: [
      { name: 'item', type: 'BankItemSummary', optional: false },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assessment.bank.item.preview': {
    propsType: 'AssessmentBankItemPreviewSlotProps',
    fields: [
      { name: 'item', type: 'BankItemSummary', optional: false },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'assessment.bank.toolbar.action': {
    propsType: 'AssessmentBankToolbarSlotProps',
    fields: [
      { name: 'filters', type: '{ type?: string }', optional: false },
      { name: 'lang', type: 'string', optional: true },
      {
        name: 'refresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主列表重载入口：插件写入题库后调用，避免「导入成功但列表不更新」。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assessment.editor.settings.addon': {
    propsType: 'AssessmentEditorSettingsAddonProps',
    fields: [
      { name: 'assessmentId', type: 'string', optional: false },
      { name: 'kind', type: 'string', optional: false },
      { name: 'settings', type: 'Record<string, unknown>', optional: false },
      { name: 'readOnly', type: 'boolean', optional: false },
      { name: 'onPatch', type: '(patch: Record<string, unknown>) => void', optional: true },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'assessment.grading.toolbar.action': {
    propsType: 'AssessmentGradingToolbarSlotProps',
    fields: [
      { name: 'assignmentId', type: 'string', optional: false },
      {
        name: 'attempts',
        type: 'Array<{\n    id: string;\n    attemptNo: number;\n    status: string;\n    score: number | null;\n    needsManualReview: boolean;\n    anonymousLabel?: string | null;\n  }>',
        optional: false,
      },
      { name: 'refresh', type: '() => void', optional: false },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'assessment.list.card': {
    propsType: 'TeacherAssessmentListCardProps',
    extends: ['AssessmentListCardCommon'],
    fields: [
      { name: 'viewer', type: "'teacher'", optional: false },
      { name: 'assessment', type: 'TeacherAssessmentCardSummary', optional: false },
    ],
  },
  'assessment.publish.preflight': {
    propsType: 'AssessmentPublishPreflightSlotProps',
    fields: [
      { name: 'assessmentId', type: 'string', optional: false },
      { name: 'classId', type: 'string', optional: false },
      { name: 'itemCount', type: 'number', optional: false },
      { name: 'totalScore', type: 'number', optional: false },
      { name: 'lang', type: 'string', optional: true },
      {
        name: 'onResult',
        type: "(result: { level: 'error' | 'warn'; code: string; message: string }) => void",
        optional: true,
      },
      {
        name: 'onClear',
        type: '(code?: string) => void',
        optional: true,
        description: '* 清除检查结果：无参清空全部，传 code 只清该条。',
      },
    ],
  },
  'assessment.stats.card': {
    propsType: 'AssessmentStatsCardSlotProps',
    fields: [
      { name: 'assignmentId', type: 'string', optional: false },
      { name: 'stats', type: 'Record<string, unknown>', optional: false },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assessment.stats.item.addon': {
    propsType: 'AssessmentStatsItemAddonProps',
    fields: [
      { name: 'assignmentId', type: 'string', optional: false },
      {
        name: 'item',
        type: '{\n    itemId: string;\n    type: string;\n    stem: string;\n    maxScore: number;\n    answered: number;\n    graded: number;\n    correct: number;\n    correctRate: number | null;\n    avgScore: number | null;\n    distribution: Record<string, number>;\n  }',
        optional: false,
      },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'assignment.card.action': {
    propsType: 'AssignmentCardActionSlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: false },
      { name: 'assignment', type: 'ClassAssignmentCardView', optional: false },
      { name: 'refresh', type: '() => void | Promise<void>', optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assignment.file.preview': {
    propsType: 'AssignmentFilePreviewSlotProps',
    fields: [
      {
        name: 'file',
        type: '{\n    id: string;\n    name: string;\n    size: number | null;\n    mime: string | null;\n  }',
        optional: false,
        description: '当前预览的附件（id / 原始文件名 / 大小）。',
      },
      {
        name: 'fileExtension',
        type: 'string',
        optional: false,
        description: '当前附件的扩展名（小写，含前导点；如 `.docx`）。宿主据此过滤贡献。',
      },
      { name: 'assignmentId', type: 'string', optional: false, description: '所属作业 id。' },
      { name: 'downloadUrl', type: 'string', optional: false, description: '带鉴权的下载地址（attachment 语义）。' },
      {
        name: 'inlineUrl',
        type: 'string',
        optional: false,
        description: '带鉴权的预览地址（仅当服务端判定该类型可内联时才会真的内联）。',
      },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assignment.list.toolbar.action': {
    propsType: 'AssignmentListToolbarActionSlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: false },
      { name: 'className', type: 'string', optional: false },
      { name: 'refresh', type: '() => void | Promise<void>', optional: false, description: '宿主作业看板重载入口。' },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assignment.submission.actions': {
    propsType: 'AssignmentSubmissionActionsSlotProps',
    fields: [
      {
        name: 'assignment',
        type: '{ id?: string | null; lessonId?: string | null } | null',
        optional: false,
        description: '提交所属作业（仅 id / lessonId，避免把完整作业正文透传给插件）。',
      },
      { name: 'submission', type: 'any', optional: false },
      { name: 'studentId', type: 'string', optional: true },
      { name: 'lessonId', type: 'string', optional: true },
      { name: 'isSelf', type: 'boolean', optional: true },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      {
        name: 'refresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主提供的数据刷新入口（重新提交 / 评分后调用）。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'assignment.submission.preview': {
    propsType: 'AssignmentSubmissionPreviewSlotProps',
    fields: [
      { name: 'submission', type: 'any', optional: false },
      { name: 'studentId', type: 'string', optional: true },
      { name: 'lessonId', type: 'string', optional: true },
      { name: 'isSelf', type: 'boolean', optional: true },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'class.batch.action': {
    propsType: 'ClassBatchActionSlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: false },
      {
        name: 'cls',
        type: 'ClassRosterSummary',
        optional: false,
        description: '目标班级（白名单投影；不再透传 class_passcode 等敏感字段）',
      },
      { name: 'lang', type: "'zh' | 'en'", optional: false },
      { name: 'selectedStudentIds', type: 'string[]', optional: false, description: '已选学生 id 数组' },
      {
        name: 'selectedStudents',
        type: 'StudentRosterSummary[]',
        optional: false,
        description: '已选学生（白名单投影；不再透传 password / private_notes 等敏感字段）',
      },
      {
        name: 'allStudents',
        type: 'StudentRosterSummary[]',
        optional: false,
        description: '本班全部学生（白名单投影）',
      },
      {
        name: 'disabled',
        type: 'boolean',
        optional: false,
        description: '未选中任何学生时为 true（与内置批量按钮同一禁用语义）',
      },
      {
        name: 'onRefresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主花名册重载入口：批量写操作完成后调用。',
      },
    ],
  },
  'class.card.badge': {
    propsType: 'ClassCardBadgeSlotProps',
    fields: [
      { name: 'cls', type: 'ClassRosterSummary', optional: false, description: '目标班级（白名单投影）' },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'class.create.source': {
    propsType: 'ClassCreateSourceSlotProps',
    fields: [
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      {
        name: 'onRefresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主班级列表重载入口：插件建班后调用。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'class.list.batch.action': {
    propsType: 'ClassListBatchActionSlotProps',
    fields: [
      { name: 'selectedClassIds', type: 'string[]', optional: false, description: '已选班级 id 数组' },
      { name: 'selectedClasses', type: 'ClassRosterSummary[]', optional: false, description: '已选班级（白名单投影）' },
      {
        name: 'disabled',
        type: 'boolean',
        optional: false,
        description: '未选中任何班级时为 true（与内置批量按钮同一禁用语义）',
      },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      {
        name: 'onRefresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主班级列表重载入口：批量写操作完成后调用。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'class.list.toolbar.action': {
    propsType: 'ClassListToolbarActionSlotProps',
    fields: [
      {
        name: 'classes',
        type: 'ClassRosterSummary[]',
        optional: false,
        description: '当前可见班级（白名单投影，按学年筛选后的教师班级列表）',
      },
      {
        name: 'selectedClassIds',
        type: 'string[]',
        optional: true,
        description: '批量模式下已选班级 id（未开批量模式为空数组）',
      },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      {
        name: 'onRefresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主班级列表重载入口：插件建班 / 同步学籍后调用。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.active_segment.main': {
    propsType: 'ClassroomActiveSegmentMainSlotProps',
    fields: [
      {
        name: 'segment',
        type: '{ id: string; title?: string; type?: string; [key: string]: unknown }',
        optional: false,
      },
      { name: 'lessonId', type: 'string | null', optional: false },
      { name: 'classId', type: 'string | null', optional: false },
      { name: 'lang', type: 'string', optional: true },
      { name: 'flow', type: 'ClassroomFlowController', optional: false },
      { name: 'onRefresh', type: '() => void', optional: true },
      {
        name: 'studentId',
        type: 'string | null',
        optional: true,
        description: '学生端主工作区专用：当前学生身份（教师视角为 null）。',
      },
      {
        name: 'studentName',
        type: 'string | null',
        optional: true,
        description: '学生端主工作区专用：当前学生姓名，便于插件直接展示而无需回查名单。',
      },
    ],
  },
  'classroom.alert.banner': {
    propsType: 'ClassroomAlertBannerSlotProps',
    fields: [
      { name: 'lessonId', type: 'string | null', optional: true },
      { name: 'classId', type: 'string | null', optional: true },
      { name: 'stage', type: 'any', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.cockpit.drawer.item': {
    propsType: 'ClassroomCockpitDrawerItemSlotProps',
    fields: [
      { name: 'lessonId', type: 'string | null', optional: true },
      { name: 'classId', type: 'string | null', optional: true },
      { name: 'stage', type: 'any', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.outline.activity_action': {
    propsType: 'ClassroomOutlineActivityActionSlotProps',
    fields: [
      {
        name: 'activity',
        type: '{\n    id: string;\n    title: string;\n    type: string;\n    order_index?: number;\n    required?: boolean | number;\n  }',
        optional: false,
        description: '该行对应的学案活动（不含 config_json / rubric_json 等重字段）',
      },
      { name: 'activityIndex', type: 'number', optional: false, description: '活动在课时内的大纲序号（从 0 开始）' },
      {
        name: 'segment',
        type: '{ id: string; title?: string; type?: string }',
        optional: false,
        description: '正在展示该大纲的环节',
      },
      { name: 'lessonId', type: 'string | null', optional: false },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.outline.page_action': {
    propsType: 'ClassroomOutlinePageActionSlotProps',
    fields: [
      {
        name: 'page',
        type: '{\n    id: string;\n    title: string;\n    order: number;\n    segmentIds?: string[];\n    segmentId?: string | null;\n    excludedSegmentIds?: string[];\n  }',
        optional: false,
        description: '该页在本环节大纲中的白板页对象',
      },
      {
        name: 'pageIndex',
        type: 'number',
        optional: false,
        description: '全局页序号（从 0 开始），与 `whiteboard.pagebar.action` 的 `currentPage` 同口径',
      },
      { name: 'isActive', type: 'boolean', optional: false, description: '该页是否正在演示（当前环节 + 当前页）' },
      {
        name: 'segment',
        type: '{ id: string; title?: string; type?: string }',
        optional: false,
        description: '该页所属/正在展示的环节',
      },
      { name: 'lessonId', type: 'string | null', optional: false },
      {
        name: 'segmentProgress',
        type: '{ segmentId: string; completed: number; total: number; percent: number } | null',
        optional: true,
        description: '* 该页所在环节的班级完成度（教师视角）：`completed` / `total` 为已解锁该环节 / 全班人数。',
      },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.post_class.exporter': {
    propsType: 'ClassroomPostClassExporterSlotProps',
    fields: [
      { name: 'lessonId', type: 'string | null', optional: true },
      { name: 'classId', type: 'string | null', optional: true },
      { name: 'lang', type: 'string', optional: true },
      {
        name: 'summaryData',
        type: '{\n    lessonTitle?: string;\n    className?: string;\n    attemptsCount?: number;\n    exitTicketStats?: { avgRating: number; count: number; topConcepts: string[] };\n  } | null',
        optional: true,
      },
      { name: 'onExport', type: '(format: string) => void', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.prep.addon': {
    propsType: 'ClassroomPrepAddonSlotProps',
    fields: [
      { name: 'packId', type: 'string', optional: false, description: '内置 Mode Pack id：`whiteboard` / `xuean`' },
      {
        name: 'prepContributionId',
        type: 'string',
        optional: false,
        description: '与 `classroom.prep` 同口径的备课贡献 id：`prep-whiteboard` / `prep-xuean`',
      },
      {
        name: 'segment',
        type: '{ id: string; title?: string; type?: string } | null',
        optional: true,
        description: '当前备课环节（未选择环节时为 null）',
      },
      { name: 'lessonId', type: 'string | null', optional: true },
      {
        name: 'isReadOnly',
        type: 'boolean',
        optional: true,
        description: '白板编辑器只读预览时为 true；学案编辑器不传',
      },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.seating.legend': {
    propsType: 'ClassroomSeatingLegendSlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: true },
      { name: 'stats', type: 'ClassroomSeatingStats', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.seating.seat_actions': {
    propsType: 'ClassroomSeatingSeatActionsSlotProps',
    fields: [
      { name: 'seat', type: 'any', optional: true },
      { name: 'student', type: 'any', optional: true },
      { name: 'isOnline', type: 'boolean', optional: true },
      { name: 'classId', type: 'string', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.seating.seat_badge': {
    propsType: 'ClassroomSeatingSeatBadgeSlotProps',
    fields: [
      {
        name: 'seat',
        type: 'any',
        optional: true,
        description: '座位分配（student_id / row_idx / col_idx）；无学生的座位不渲染本槽位',
      },
      { name: 'student', type: 'any', optional: true },
      { name: 'isOnline', type: 'boolean', optional: true },
      { name: 'classId', type: 'string', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.seating.summary': {
    propsType: 'ClassroomSeatingSummarySlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: true },
      { name: 'stats', type: 'ClassroomSeatingStats', optional: true },
      { name: 'onlineStudentIds', type: 'string[]', optional: true, description: 'WebSocket 实时在线学生 id 列表' },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.seating.toolbar': {
    propsType: 'ClassroomSeatingToolbarSlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: true },
      {
        name: 'lab',
        type: 'any',
        optional: true,
        description: '当前机房（含 room_number / rows / cols）；班级未分配机房时整个座位图不渲染，实际恒非空',
      },
      { name: 'stats', type: 'ClassroomSeatingStats', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'classroom.stage.display.ticker': {
    propsType: 'ClassroomStageDisplayTickerSlotProps',
    fields: [
      { name: 'lessonId', type: 'string | null', optional: true },
      { name: 'lessonTitle', type: 'string', optional: true },
      { name: 'stage', type: 'any', optional: true },
      { name: 'data', type: 'any', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'computer_lab.seat.overlay': {
    propsType: 'ComputerLabSeatOverlaySlotProps',
    fields: [
      { name: 'labId', type: 'string', optional: true },
      { name: 'row', type: 'number', optional: true },
      { name: 'col', type: 'number', optional: true },
      {
        name: 'seat',
        type: 'any',
        optional: true,
        description: '有学生时为学生座位分配；空座位为 null（按 isOccupied 区分）',
      },
      { name: 'isOccupied', type: 'boolean', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'computer_lab.seating.sidebar': {
    propsType: 'ComputerLabSeatingSidebarSlotProps',
    fields: [
      { name: 'labId', type: 'string', optional: true },
      { name: 'classId', type: 'string | null', optional: true },
      { name: 'assignedSeats', type: 'any[]', optional: true },
      { name: 'unassignedStudents', type: 'any[]', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'computer_lab.seating.toolbar': {
    propsType: 'ComputerLabSeatingToolbarSlotProps',
    fields: [
      { name: 'labId', type: 'string', optional: true },
      { name: 'classId', type: 'string | null', optional: true },
      { name: 'assignedSeats', type: 'any[]', optional: true },
      { name: 'setAssignedSeats', type: '(updater: any[] | ((prev: any[]) => any[])) => void', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'computer_lab.toolbar.action': {
    propsType: 'ComputerLabToolbarActionSlotProps',
    fields: [
      { name: 'activeLab', type: 'any', optional: true },
      { name: 'computerLabs', type: 'any[]', optional: true },
      { name: 'onRefresh', type: '() => void', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'computer_lab.unassigned.item': {
    propsType: 'ComputerLabUnassignedItemSlotProps',
    fields: [
      { name: 'student', type: 'any', optional: true },
      { name: 'classId', type: 'string | null', optional: true },
      { name: 'labId', type: 'string', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'course.card.action': {
    propsType: 'CourseCardActionSlotProps',
    fields: [
      { name: 'course', type: 'any', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'onRefresh', type: '() => void', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'course.card.badge': {
    propsType: 'CourseCardBadgeSlotProps',
    fields: [
      { name: 'course', type: 'any', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'course.list.toolbar.action': {
    propsType: 'CourseListToolbarActionSlotProps',
    fields: [
      { name: 'selectedCourseIds', type: 'string[]', optional: true },
      { name: 'courses', type: 'any[]', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'onRefresh', type: '() => void', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'courseware.attempt.answer_details': {
    propsType: 'CoursewareAnswerDetailSlotProps',
    fields: [
      { name: 'attemptId', type: 'string', optional: false },
      { name: 'coursewareId', type: 'string | null', optional: true },
      {
        name: 'question',
        type: '{\n    qid: string;\n    kind: string | null;\n    stem: string | null;\n    response: unknown;\n    label: string | null;\n    isCorrect: boolean | null;\n    score: number | null;\n    maxScore: number | null;\n    elapsedMs: number | null;\n    changes: number;\n    source: string | null;\n  }',
        optional: false,
      },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'courseware.card.action': {
    propsType: 'CoursewareCardActionSlotProps',
    fields: [
      { name: 'courseware', type: 'CoursewareCardView', optional: false },
      { name: 'refresh', type: '() => void | Promise<void>', optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'courseware.hub.toolbar': {
    propsType: 'CoursewareHubToolbarSlotProps',
    fields: [
      { name: 'refresh', type: '() => void | Promise<void>', optional: false, description: '宿主课件列表重载入口。' },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'editor.segment.action': {
    propsType: 'EditorSegmentActionSlotProps',
    fields: [
      { name: 'segment', type: 'any', optional: true },
      { name: 'segmentId', type: 'string', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'readOnly', type: 'boolean', optional: true },
      { name: 'onPatch', type: '(patch: any) => void', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'gradebook.column.addon': {
    propsType: 'GradebookColumnAddonSlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: false },
      { name: 'semesterName', type: 'string', optional: false },
      { name: 'row', type: 'SemesterGradeRowView', optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'gradebook.toolbar.action': {
    propsType: 'GradebookToolbarActionSlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: false },
      { name: 'className', type: 'string', optional: false },
      { name: 'semesterName', type: 'string', optional: false },
      {
        name: 'weights',
        type: '{ attendance: number; progress: number; assignment: number; exam: number }',
        optional: false,
        description: '当前生效的四维权重（0~1 小数，与宿主存储口径一致）',
      },
      {
        name: 'refresh',
        type: '() => void | Promise<void>',
        optional: false,
        description: '宿主成绩单重载入口：插件改分/改权重后调用。',
      },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'header.action': {
    propsType: 'HeaderActionSlotProps',
    fields: [
      { name: 'session', type: 'any', optional: true },
      {
        name: 'currentRole',
        type: "'teacher' | 'student'",
        optional: false,
        description: "当前工作台视角（教师账号模拟学生时为 'student'）",
      },
      { name: 'lang', type: "'zh' | 'en'", optional: false },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'header.status_pill': {
    propsType: 'HeaderStatusPillSlotProps',
    fields: [
      { name: 'dbConnected', type: 'boolean', optional: true },
      { name: 'dbStatus', type: 'string', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'notification.item': {
    propsType: 'NotificationItemSlotProps',
    fields: [
      { name: 'notification', type: 'NotificationView', optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'peer_review.showcase.widget': {
    propsType: 'PeerReviewShowcaseWidgetSlotProps',
    fields: [
      { name: 'workA', type: 'unknown', optional: true },
      { name: 'workB', type: 'unknown', optional: true },
      { name: 'annotations', type: 'unknown[]', optional: true },
      { name: 'isAnonymous', type: 'boolean', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'peer_review.work.preview': {
    propsType: 'PeerReviewWorkPreviewSlotProps',
    fields: [
      { name: 'work', type: 'any', optional: true },
      { name: 'slot', type: "'A' | 'B'", optional: true },
      { name: 'isAnonymous', type: 'boolean', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'plugin.center.tab': {
    propsType: 'PluginCenterTabSlotProps',
    fields: [
      {
        name: 'activeTab',
        type: 'string',
        optional: false,
        description: '当前激活的 tab id（内建 tab 不会走到这里，只有贡献 tab 才渲染）',
      },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'stage.display.action': {
    propsType: 'StageDisplayActionSlotProps',
    fields: [
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'lessonTitle', type: 'string', optional: true },
      { name: 'stage', type: 'string', optional: true },
      { name: 'data', type: 'any', optional: true },
      { name: 'isFullscreen', type: 'boolean', optional: true },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      { name: 'onToggleFullscreen', type: '() => void', optional: true },
      { name: 'onOpenPeerReview', type: '() => void', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'stage.display.card': {
    propsType: 'StageDisplayCardSlotProps',
    fields: [
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'lessonTitle', type: 'string', optional: true },
      { name: 'stage', type: 'string', optional: true },
      { name: 'data', type: 'any', optional: true },
      { name: 'isFullscreen', type: 'boolean', optional: true },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'stage.display.overlay': {
    propsType: 'StageDisplayOverlaySlotProps',
    fields: [
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'lessonTitle', type: 'string', optional: true },
      { name: 'stage', type: 'string', optional: true },
      { name: 'data', type: 'any', optional: true },
      { name: 'isFullscreen', type: 'boolean', optional: true },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'statusbar.item': {
    propsType: 'StatusbarItemSlotProps',
    fields: [
      { name: 'session', type: 'any', optional: true },
      { name: 'currentRole', type: "'teacher' | 'student'", optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: false },
      {
        name: 'isOnline',
        type: 'boolean',
        optional: false,
        description: '浏览器网络在线状态（navigator.onLine + online/offline 事件）',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'student.assignment.toolbar.action': {
    propsType: 'StudentAssignmentToolbarActionSlotProps',
    fields: [
      { name: 'assignment', type: 'any', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'student.dashboard.hero_widget': {
    propsType: 'StudentDashboardHeroWidgetSlotProps',
    fields: [
      { name: 'studentId', type: 'string | null', optional: true },
      { name: 'students', type: 'any[]', optional: true },
      { name: 'studentDashboardData', type: 'any', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'student.enroll.source': {
    propsType: 'StudentEnrollSourceSlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: false },
      { name: 'classInfo', type: 'ClassRosterSummary', optional: false, description: '目标班级（白名单投影）' },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      {
        name: 'onRefresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主花名册重载入口：学生注册/加入本班后调用。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'student.lesson.notes_addon': {
    propsType: 'StudentLessonNotesAddonSlotProps',
    fields: [
      { name: 'lessonId', type: 'string | null', optional: true },
      { name: 'studentId', type: 'string | null', optional: true },
      { name: 'activeSegmentId', type: 'string | null', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'student.lesson.toolbox': {
    propsType: 'StudentLessonToolboxSlotProps',
    fields: [
      { name: 'lessonId', type: 'string | null', optional: true },
      { name: 'studentId', type: 'string | null', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'student.roster.filter': {
    propsType: 'StudentRosterFilterSlotProps',
    fields: [
      { name: 'students', type: 'StudentRosterSummary[]', optional: false, description: '本班学生（白名单投影）' },
      {
        name: 'rosterTagFilter',
        type: 'string',
        optional: false,
        description: "当前激活过滤键（内建 'all'/'General'/'Academic'/'Behavioral'/'SpecialCare' 或插件自定义键）",
      },
      {
        name: 'setRosterTagFilter',
        type: '(v: string) => void',
        optional: false,
        description: '切换过滤键；插件自定义键需自负责其过滤语义（宿主按同名键收敛）',
      },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'student.roster.summary': {
    propsType: 'StudentRosterSummarySlotProps',
    fields: [
      { name: 'classId', type: 'string', optional: false },
      { name: 'cls', type: 'ClassRosterSummary', optional: false, description: '目标班级（白名单投影）' },
      { name: 'students', type: 'StudentRosterSummary[]', optional: false, description: '本班学生（白名单投影）' },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'student.row.action': {
    propsType: 'StudentRowActionSlotProps',
    fields: [
      { name: 'student', type: 'StudentRosterSummary', optional: false, description: '目标学生（白名单投影）' },
      { name: 'classId', type: 'string', optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      {
        name: 'onRefresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主花名册重载入口：操作改变了学生归属/属性后调用。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'student.row.badge': {
    propsType: 'StudentRowBadgeSlotProps',
    fields: [
      { name: 'student', type: 'StudentRosterSummary', optional: false, description: '目标学生（白名单投影）' },
      { name: 'classId', type: 'string', optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
    ],
  },
  'student.row.tab': {
    propsType: 'StudentRowTabSlotProps',
    fields: [
      { name: 'renderType', type: "'button' | 'panel'", optional: false },
      { name: 'studentId', type: 'string', optional: false },
      { name: 'classId', type: 'string', optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      {
        name: 'studentActiveTab',
        type: 'string',
        optional: true,
        description: 'button 形态：当前激活 tab（内建 progress/settings/notes 或 `plugin:{pluginId}/{extId}`）',
      },
      {
        name: 'setStudentActiveTab',
        type: '(tab: string) => void',
        optional: true,
        description: 'button 形态：切换激活 tab',
      },
      {
        name: 'student',
        type: 'StudentRosterSummary',
        optional: true,
        description: 'panel 形态：目标学生（白名单投影）',
      },
    ],
  },
  'student.settings.addon': {
    propsType: 'StudentSettingsAddonSlotProps',
    fields: [
      { name: 'student', type: 'StudentRosterSummary', optional: false, description: '目标学生（白名单投影）' },
      { name: 'classId', type: 'string', optional: false },
      { name: 'lang', type: "'zh' | 'en'", optional: true },
      {
        name: 'onRefresh',
        type: '() => void | Promise<void>',
        optional: true,
        description: '宿主花名册重载入口：附加设置写操作完成后调用。',
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'timetable.card.badge': {
    propsType: 'TimetableCardBadgeSlotProps',
    fields: [
      { name: 'schedule', type: 'any', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'timetable.toolbar.action': {
    propsType: 'TimetableToolbarActionSlotProps',
    fields: [
      { name: 'schedules', type: 'any[]', optional: true },
      { name: 'currentWeekMonday', type: 'string | null', optional: true },
      { name: 'lang', type: 'string', optional: true },
      { name: 'onRefresh', type: '() => void', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'whiteboard.context_menu': {
    propsType: 'WhiteboardContextMenuSlotProps',
    fields: [
      { name: 'target', type: "'element' | 'canvas'", optional: false },
      { name: 'element', type: 'any | null', optional: false },
      { name: 'elementId', type: 'string | null', optional: false },
      { name: 'elementType', type: 'string | null', optional: false },
      { name: 'data', type: 'Record<string, any> | null', optional: false },
      { name: 'point', type: '{ x: number; y: number }', optional: false },
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'classId', type: 'string | null', optional: true },
      {
        name: 'onElementUpdate',
        type: '(elementId: string, patch: Record<string, any>) => Promise<void>',
        optional: true,
      },
      { name: 'onClose', type: '() => void', optional: false },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'whiteboard.page_drawer.action': {
    propsType: 'WhiteboardPageDrawerActionSlotProps',
    fields: [
      {
        name: 'pages',
        type: 'Array<{\n    id: string;\n    title: string;\n    order: number;\n    segmentIds?: string[];\n    segmentId?: string | null;\n    excludedSegmentIds?: string[];\n  }>',
        optional: false,
      },
      { name: 'currentPage', type: 'number', optional: false },
      { name: 'activeSegmentId', type: 'string | null', optional: true },
      { name: 'onCloseDrawer', type: '() => void', optional: false },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'whiteboard.pagebar.action': {
    propsType: 'WhiteboardPagebarActionSlotProps',
    fields: [
      {
        name: 'pages',
        type: 'Array<{\n    id: string;\n    title: string;\n    order: number;\n    segmentIds?: string[];\n    segmentId?: string | null;\n    excludedSegmentIds?: string[];\n  }>',
        optional: false,
      },
      { name: 'currentPage', type: 'number', optional: false },
      { name: 'activeSegmentId', type: 'string | null', optional: true },
      { name: 'onSwitchPage', type: '(idx: number) => void', optional: false },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'whiteboard.properties.addon': {
    propsType: 'WhiteboardPropertiesAddonSlotProps',
    fields: [
      { name: 'elementId', type: 'string', optional: false },
      { name: 'elementType', type: 'string', optional: false },
      { name: 'data', type: 'Record<string, any>', optional: false },
      { name: 'updateData', type: '(partial: Record<string, any>) => void', optional: false },
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'isSyncing', type: 'boolean', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'whiteboard.renderer': {
    propsType: 'WhiteboardRendererSlotProps',
    fields: [
      { name: 'element', type: 'any', optional: false },
      { name: 'elementId', type: 'string', optional: false },
      { name: 'elementType', type: 'string', optional: false },
      { name: 'data', type: 'Record<string, any>', optional: false },
      { name: 'width', type: 'number', optional: false },
      { name: 'height', type: 'number', optional: false },
      { name: 'isSelected', type: 'boolean', optional: true },
      { name: 'readOnly', type: 'boolean', optional: true },
      { name: 'userRole', type: "'teacher' | 'student'", optional: true },
      { name: 'lessonId', type: 'string', optional: true },
      { name: 'classId', type: 'string | null', optional: true },
      {
        name: 'onElementUpdate',
        type: '(elementId: string, patch: Record<string, any>) => Promise<void>',
        optional: true,
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'whiteboard.selection.toolbar': {
    propsType: 'WhiteboardSelectionToolbarSlotProps',
    fields: [
      { name: 'element', type: 'any', optional: false },
      { name: 'elementId', type: 'string', optional: false },
      { name: 'elementType', type: 'string', optional: false },
      { name: 'data', type: 'Record<string, any>', optional: false },
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'classId', type: 'string | null', optional: true },
      {
        name: 'onElementUpdate',
        type: '(elementId: string, patch: Record<string, any>) => Promise<void>',
        optional: true,
      },
      { name: 'onOpenProperties', type: '() => void', optional: true },
      { name: 'onDelete', type: '(elementId: string) => void | Promise<void>', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'xuean.activity.card.action': {
    propsType: 'XueanActivityCardActionSlotProps',
    fields: [
      { name: 'activity', type: 'XueanActivitySummary', optional: false },
      { name: 'index', type: 'number', optional: false },
      { name: 'lang', type: 'string', optional: true },
      { name: 'commandPayload', type: '{ activityId: string; lessonId: string; index: number }', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'xuean.activity.card.badge': {
    propsType: 'XueanActivityCardBadgeSlotProps',
    fields: [
      { name: 'activity', type: 'XueanActivitySummary', optional: false },
      { name: 'index', type: 'number', optional: false },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'xuean.activity.editor.footer': {
    propsType: 'XueanActivityEditorFooterSlotProps',
    fields: [
      { name: 'activityType', type: 'string', optional: false },
      { name: 'activity', type: 'XueanActivitySummary | null', optional: false },
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'lang', type: 'string', optional: true },
      {
        name: 'onSaved',
        type: '() => void | Promise<void>',
        optional: true,
        description: '保存成功后通知宿主刷新列表；插件不实现保存时可不调用。',
      },
      {
        name: 'commandPayload',
        type: '{ activityId?: string; lessonId: string; activityType: string }',
        optional: true,
      },
    ],
  },
  'xuean.activity.editor.section': {
    propsType: 'XueanActivityEditorSectionSlotProps',
    fields: [
      {
        name: 'sectionId',
        type: "'basic' | 'config' | 'schedule' | 'flags' | 'grading' | 'surface'",
        optional: false,
        description: '分组标识，与弹窗里的 6 个 `FormSection` 一一对应',
      },
      { name: 'activityType', type: 'string', optional: false },
      { name: 'activity', type: 'XueanActivitySummary | null', optional: false },
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'lang', type: 'string', optional: true },
      {
        name: 'onSaved',
        type: '() => void | Promise<void>',
        optional: true,
        description: '插件写入自己的字段后，可调用它通知宿主刷新活动列表。',
      },
      {
        name: 'commandPayload',
        type: '{ activityId?: string; lessonId: string; activityType: string; sectionId: string }',
        optional: true,
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'xuean.activity.student': {
    propsType: 'XueanActivityStudentSlotProps',
    fields: [
      {
        name: 'activity',
        type: '{\n    id: string;\n    lesson_id: string;\n    type: string;\n    title: string;\n    config_json?: string | null;\n    [key: string]: unknown;\n  }',
        optional: false,
      },
      { name: 'activityType', type: 'string', optional: false },
      { name: 'lessonId', type: 'string', optional: false },
      {
        name: 'progress',
        type: '{\n    status: string;\n    progress_percent: number;\n    score?: number | null;\n    verified?: boolean;\n  } | null',
        optional: true,
        description: '当前学生的活动进度；未开始或无记录时为 null。',
      },
      {
        name: 'studentId',
        type: 'string | null',
        optional: true,
        description: '当前学生身份（宿主注入，插件不应自行从全局 store 推断）。',
      },
      { name: 'classId', type: 'string | null', optional: true },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'xuean.activity.student.addon': {
    propsType: 'XueanActivityStudentAddonSlotProps',
    fields: [
      {
        name: 'activity',
        type: '{\n    id: string;\n    lesson_id: string;\n    type: string;\n    title: string;\n    config_json?: string | null;\n    [key: string]: unknown;\n  }',
        optional: false,
      },
      { name: 'activityType', type: 'string', optional: false },
      { name: 'lessonId', type: 'string', optional: false },
      {
        name: 'progress',
        type: '{\n    status: string;\n    progress_percent: number;\n    score?: number | null;\n    verified?: boolean;\n  } | null',
        optional: true,
      },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'xuean.activity.teacher': {
    propsType: 'XueanActivityTeacherSlotProps',
    fields: [
      {
        name: 'activity',
        type: '{\n    id: string;\n    lesson_id: string;\n    type: string;\n    title: string;\n    order_index?: number;\n    [key: string]: unknown;\n  }',
        optional: false,
      },
      { name: 'activityType', type: 'string', optional: false },
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'classId', type: 'string | null', optional: false },
      {
        name: 'summary',
        type: '{ total: number; done: number; pending: number } | null',
        optional: true,
        description: '活动完成概览（已交 / 应交 / 待处理），宿主聚合后注入，插件无需自行统计。',
      },
      {
        name: 'expanded',
        type: 'boolean',
        optional: true,
        description: '展开状态：学生明细表是否展开，插件可据此决定是否渲染重型内容。',
      },
      {
        name: 'progress',
        type: 'ActivityProgressSlotView[]',
        optional: true,
        description: '* 该活动的逐生进度快照（与只读服务 `progressRead.listActivityProgress` 同构）。',
      },
      {
        name: 'revision',
        type: 'number',
        optional: true,
        description: '`progress` 中的最大 `revision`；宿主每次落库都会推进，可用来跳过重复渲染。',
      },
    ],
  },
  'xuean.courseware.card.action': {
    propsType: 'XueanCoursewareCardActionSlotProps',
    fields: [
      { name: 'coursewareUuid', type: 'string', optional: false },
      { name: 'coursewareName', type: 'string', optional: false },
      { name: 'activityId', type: 'string', optional: true },
      { name: 'lessonId', type: 'string', optional: true },
      { name: 'lang', type: 'string', optional: true },
      {
        name: 'commandPayload',
        type: '{ coursewareUuid: string; activityId?: string; lessonId?: string }',
        optional: false,
      },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'xuean.editor.toolbar': {
    propsType: 'XueanEditorToolbarSlotProps',
    fields: [
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'activities', type: 'XueanActivitySummary[]', optional: false },
      { name: 'refresh', type: '() => void | Promise<void>', optional: false },
      { name: 'lang', type: 'string', optional: true },
      { name: 'dispatcher', type: 'IHostActionDispatcher', optional: true },
    ],
  },
  'xuean.home.block': {
    propsType: 'XueanHomeBlockSlotProps',
    fields: [
      { name: 'lessonId', type: 'string', optional: false },
      {
        name: 'blocks',
        type: 'Array<{ id: string; block_type: string; order_index: number; [key: string]: unknown }>',
        optional: false,
      },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
  'xuean.progress.summary': {
    propsType: 'XueanProgressSummarySlotProps',
    fields: [
      { name: 'lessonId', type: 'string', optional: false },
      { name: 'completedCount', type: 'number', optional: false },
      { name: 'total', type: 'number', optional: false },
      { name: 'percent', type: 'number', optional: false },
      { name: 'lang', type: 'string', optional: true },
    ],
  },
};
