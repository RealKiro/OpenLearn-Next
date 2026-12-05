import { v7 as uuidv7 } from 'uuid';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  ICommandBusServiceToken,
  IActionRegistryServiceToken,
  IEventBusServiceToken,
  IDatabaseToken,
  IPluginHostToken,
  IPluginLifecycleManagerToken,
  IPluginDistributionManagerToken,
  ICoursewareRuntimeScriptRegistryToken,
} from '../core/di/interfaces.js';
import type { PluginContext } from '@openlearn/plugin-sdk';
import { hasDataSubmission, hasScoreDisplay, injectScoreSubmissionUsingAI } from './ai-submit-injector.js';
import { insertCoursewareWithImportPolicy, resolveCoursewareImportPolicy } from './courseware-policy-import.js';
import { SCORE_MONITOR_SCRIPT, SCORE_MONITOR_SCRIPT_ID, SCORE_MONITOR_SCRIPT_OWNER } from './score-monitor-script.js';
import {
  ANSWER_DETAIL_PROBE_ID,
  ANSWER_DETAIL_PROBE_OWNER,
  ANSWER_DETAIL_PROBE_SCRIPT,
  ANSWER_DETAIL_SCHEMA,
} from './answer-detail-probe.js';
import { normalizeCompletionRatio } from '../courseware-adapters/completion.js';
import { resolveProtocolForStorageDir, writeProtocolSidecar } from '../courseware-adapters/node.js';
import { toSubmissionProtocolSource } from '../courseware-adapters/protocol.js';
import { resolveDataDir } from '../core/db/backup-paths.js';
import { resolveCourseDeliveryMode } from '../core/plugin-host/course-delivery-mode.js';
import { resolvePluginCommandType } from '../core/plugin-host/plugin-namespace.js';
import {
  evaluateManifestPlatformCompatibility,
  type PlatformCompatVerdict,
} from '../core/plugin-host/platform-compat.js';
import {
  aggregateAttemptScore,
  describeAggregation,
  listScoreConfigs,
  readAttemptRawEvents,
  resolveScoreConfig,
  saveScoreConfig,
  type ScoreAggregation,
} from './courseware-score.js';
import {
  applyQuestionGrades,
  normalizeGradePayload,
  readAnswerDetails,
  splitCollector,
} from './courseware-answer-details.js';
// R-4：命令 handler 的 base64 Buffer → 临时 ZIP 文件（安装链路只持路径）
import { removeTempZip, writeBufferToTempZip } from '../core/esm-loader/install-utils.js';
import { recordSecurityAudit } from '../core/observability/audit-log.js';
// Issue #227：口令摘要统一走 bcrypt（与种子账号 / 名册入口同源）。
import { hashPassword } from '../core/db/index.js';
// IL00IP：课件元数据统一写入口（原始文件名 / 大小 / 上传者快照）。
import { actorUserId, insertCoursewareRow, resolveUploaderName } from '../core/db/courseware-meta.js';
import { hashCoursewareDirectory, hashCoursewareFile, hashCoursewareZipEntries } from '../core/db/courseware-hash.js';
import { COURSEWARE_LIST_LIMIT, listCoursewareRows } from './courseware-list.js';
import { collectCoursewareUsage, resolveCoursewareUsage } from './courseware-usage.js';
import { collectCoursewareDuplicateGroups } from './courseware-duplicates.js';
import { applyCoursewarePolicyBatch, COURSEWARE_POLICY_BATCH_ACTIONS } from './courseware-policy-batch.js';

/** 平台原生课件运行时脚本注册表的引用（供 deactivate 声明式回收） */
let nativeRuntimeScriptRegistry: any = null;

function copyFolderSync(src: string, dest: string) {
  if ((fs as any).cpSync) {
    (fs as any).cpSync(src, dest, { recursive: true });
  } else {
    fs.mkdirSync(dest, { recursive: true });
    fs.readdirSync(src).forEach((child) => {
      const srcChild = path.join(src, child);
      const destChild = path.join(dest, child);
      if (fs.lstatSync(srcChild).isDirectory()) {
        copyFolderSync(srcChild, destChild);
      } else {
        fs.copyFileSync(srcChild, destChild);
      }
    });
  }
}

export const BuiltinPlugin = {
  manifest: {
    id: '@openlearn/plugin-builtin',
    name: '课堂核心插件',
    version: '1.0.0',
    main: 'index.js',
    requires: [
      '@openlearn/core:ICommandBusService@^1.0.0',
      '@openlearn/core:IActionRegistryService@^1.0.0',
      '@openlearn/core:IEventBusService@^1.0.0',
      '@openlearn/core:IDatabase@^1.0.0',
      '@openlearn/core:IPluginHost@^1.0.0',
    ],
    capabilitiesProposed: ['lesson:read', 'lesson:write', 'whiteboard:read', 'whiteboard:write'],
    engines: { openlearn: '>=0.2.5' },
  },
  activate: async (ctx: PluginContext) => {
    const commandBus = ctx.services.commandBus;
    const actionRegistry = ctx.services.actionRegistry;
    const eventBus = ctx.services.eventBus;
    const db = await ctx.resolve(IDatabaseToken);
    const pluginHost = await ctx.resolve(IPluginHostToken);
    // P7-A2 Stage 3: 通过统一 facade 处理 install/uninstall（1:1 委托同一 PluginHost）
    const lifecycleManager = await ctx.resolve(IPluginLifecycleManagerToken);
    const distributionManager = await ctx.resolve(IPluginDistributionManagerToken);

    // 0. 平台原生「课件运行时脚本」：分数变量监视器（阶段 B）+ 逐题作答明细探针（IL07DM）
    // 注册点归平台所有（内置插件 critical，永不因第三方插件停用而失效）。
    // 课件 iframe 是 opaque origin，父窗口无法观测其内部变量，注入脚本是唯一通道；
    // 分数监视器采集到分数变化后以 `LMS.saveProgress({ score, watch })` 上报，
    // 由 packages/plugins/courseware-score.ts 按 score_policy 聚合为官方成绩；
    // 逐题探针则以 `LMS.log('answer_detail', …)` 上报逐题作答明细（不参与成绩聚合）。
    try {
      const runtimeScriptRegistry: any = await ctx.resolve(ICoursewareRuntimeScriptRegistryToken);
      if (runtimeScriptRegistry && typeof runtimeScriptRegistry.register === 'function') {
        runtimeScriptRegistry.register(SCORE_MONITOR_SCRIPT_OWNER, {
          id: SCORE_MONITOR_SCRIPT_ID,
          description: '平台原生分数变量监视器：采集课件内代表分数的变量并持续上报为成绩样本',
          source: SCORE_MONITOR_SCRIPT,
          position: 'body-end',
          priority: 200,
        });
        runtimeScriptRegistry.register(ANSWER_DETAIL_PROBE_OWNER, {
          id: ANSWER_DETAIL_PROBE_ID,
          description: '平台原生逐题作答明细探针：采集每题的选择值/文本/耗时并上报 answer_detail 事件',
          source: ANSWER_DETAIL_PROBE_SCRIPT,
          position: 'body-end',
          priority: 210,
          kind: 'answer-probe',
          probe: { schema: ANSWER_DETAIL_SCHEMA },
        });
        nativeRuntimeScriptRegistry = runtimeScriptRegistry;
      }
    } catch (err) {
      console.warn('[builtin] 注册原生课件运行时脚本失败（已忽略）:', (err as Error).message);
    }

    // 1. LESSON HANDLER
    const createLessonCmdType = 'lesson.create';
    await actionRegistry.register({
      id: 'core-lesson-create',
      commandType: createLessonCmdType,
      description: '创建新课程，输入标题和可选的初始内容',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING', description: '课程标题' },
          content: { type: 'STRING', description: '课程的初始 Markdown 内容，请生成一段简短的介绍或教学大纲' },
          deliveryMode: {
            type: 'STRING',
            description: '课程交付模式：whiteboard（白板，默认）或 xuean（学案）。不是门户教学模式标签。',
          },
          modePackId: {
            type: 'STRING',
            description:
              '模式包 id（manifest contributes["mode.pack"].id）。已由服务端校验可用性；缺省时按 deliveryMode 推导内置包。',
          },
        },
        required: ['title', 'content'],
      },
    });

    await commandBus.registerHandler(createLessonCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const lessonId = uuidv7();
        const rawCreatorId = payload.creatorId || command.actorId || 'admin';
        const creatorId =
          typeof rawCreatorId === 'string' && rawCreatorId.startsWith('user:')
            ? rawCreatorId.split(':')[1]
            : rawCreatorId;

        const deliveryMode = resolveCourseDeliveryMode(payload.deliveryMode);
        const modePackId =
          typeof payload.modePackId === 'string' && payload.modePackId.trim() ? payload.modePackId.trim() : null;
        const stmt = db.prepare(
          'INSERT INTO lessons (id, title, content, creator_id, created_at, updated_at, delivery_mode, mode_pack_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        );
        stmt.run(
          lessonId,
          payload.title,
          payload.content || '',
          creatorId,
          Date.now(),
          Date.now(),
          deliveryMode,
          modePackId,
        );

        await eventBus.publish({
          id: uuidv7(),
          type: 'lesson.created',
          source: 'builtin.lesson',
          payload: { id: lessonId, title: payload.title, creatorId },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { lessonId };
      },
    });

    // 1.5 LESSON UPDATE HANDLER
    const updateLessonCmdType = 'lesson.update';
    await actionRegistry.register({
      id: 'core-lesson-update',
      commandType: updateLessonCmdType,
      description: '更新已有课程的内容',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '要更新的课程 ID' },
          content: { type: 'STRING', description: '课程的新 Markdown 内容' },
        },
        required: ['lessonId', 'content'],
      },
    });

    await commandBus.registerHandler(updateLessonCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const stmt = db.prepare('UPDATE lessons SET content = ?, updated_at = ? WHERE id = ?');
        stmt.run(payload.content, Date.now(), payload.lessonId);

        await eventBus.publish({
          id: uuidv7(),
          type: 'lesson.updated',
          source: 'builtin.lesson',
          payload: { id: payload.lessonId },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { lessonId: payload.lessonId };
      },
    });

    // 1.6 LESSON UPDATE TIMELINE HANDLER
    const updateTimelineCmdType = 'lesson.update_timeline';
    await actionRegistry.register({
      id: 'core-lesson-update-timeline',
      commandType: updateTimelineCmdType,
      description: '设置或更新课程的完整环节时间线列表',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '要更新的课程 ID' },
          timeline: { description: '环节时间线的 JSON 字符串或数组' },
        },
        required: ['lessonId', 'timeline'],
      },
    });

    await commandBus.registerHandler(updateTimelineCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        let timelineStr: string;
        if (typeof payload.timeline === 'string') {
          timelineStr = payload.timeline;
        } else if (Array.isArray(payload.timeline)) {
          timelineStr = JSON.stringify(payload.timeline);
        } else {
          timelineStr = JSON.stringify([]);
        }

        const stmt = db.prepare('UPDATE lessons SET timeline = ?, updated_at = ? WHERE id = ?');
        stmt.run(timelineStr, Date.now(), payload.lessonId);

        await eventBus.publish({
          id: uuidv7(),
          type: 'lesson.timeline_updated',
          source: 'builtin.lesson',
          payload: { id: payload.lessonId, timeline: timelineStr },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { lessonId: payload.lessonId, success: true };
      },
    });

    // 1.7 LESSON ADD TIMELINE SEGMENT HANDLER
    const addSegmentCmdType = 'lesson.add_segment';
    await actionRegistry.register({
      id: 'core-lesson-add-segment',
      commandType: addSegmentCmdType,
      description: '向课程时间线添加一个环节（如：讲授、互动练习、测验、休息）',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '要编辑的课程 ID' },
          title: { type: 'STRING', description: '本环节的标题' },
          duration: { type: 'STRING', description: '本环节的时长（如：10m、15m、5m）' },
          type: { type: 'STRING', description: '活动类型（lecture、practice、quiz、break）' },
          notes: { type: 'STRING', description: '可选的环节教学指导、提示或白板指令' },
          color: { type: 'STRING', description: '可选的 Tailwind 背景边框类名或颜色名' },
          index: { type: 'INTEGER', description: '插入的位置索引（可选，默认为末尾追加）' },
        },
        required: ['lessonId', 'title', 'duration', 'type'],
      },
    });

    await commandBus.registerHandler(addSegmentCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const lesson = db.prepare('SELECT timeline FROM lessons WHERE id = ?').get(payload.lessonId) as any;
        if (!lesson) {
          throw new Error(`Lesson ${payload.lessonId} not found`);
        }

        let segments: any[] = [];
        if (lesson.timeline) {
          try {
            segments = typeof lesson.timeline === 'string' ? JSON.parse(lesson.timeline) : lesson.timeline;
            if (!Array.isArray(segments)) segments = [];
          } catch (e) {
            segments = [];
          }
        }

        const newSegment = {
          id: uuidv7(),
          title: payload.title,
          duration: payload.duration,
          type: payload.type,
          notes: payload.notes || '',
          color: payload.color || 'bg-indigo-50 border-indigo-200 text-indigo-700',
        };

        const insertIndex = typeof payload.index === 'number' ? payload.index : segments.length;
        segments.splice(insertIndex, 0, newSegment);

        const timelineStr = JSON.stringify(segments);
        db.prepare('UPDATE lessons SET timeline = ?, updated_at = ? WHERE id = ?').run(
          timelineStr,
          Date.now(),
          payload.lessonId,
        );

        await eventBus.publish({
          id: uuidv7(),
          type: 'lesson.timeline_updated',
          source: 'builtin.lesson',
          payload: { id: payload.lessonId, timeline: timelineStr },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { lessonId: payload.lessonId, segment: newSegment, success: true };
      },
    });

    // 1.75 LESSON REMOVE TIMELINE SEGMENT HANDLER
    const removeSegmentCmdType = 'lesson.remove_segment';
    await actionRegistry.register({
      id: 'core-lesson-remove-segment',
      commandType: removeSegmentCmdType,
      description: '通过 ID 或索引从课程时间线中删除环节',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '要编辑的课程 ID' },
          segmentId: { type: 'STRING', description: '要删除的环节 ID（如未提供索引则必填）' },
          index: { type: 'INTEGER', description: '要删除的环节位置索引（如未提供 segmentId 则必填）' },
        },
        required: ['lessonId'],
      },
    });

    await commandBus.registerHandler(removeSegmentCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const lesson = db.prepare('SELECT timeline FROM lessons WHERE id = ?').get(payload.lessonId) as any;
        if (!lesson) {
          throw new Error(`Lesson ${payload.lessonId} not found`);
        }

        let segments: any[] = [];
        if (lesson.timeline) {
          try {
            segments = typeof lesson.timeline === 'string' ? JSON.parse(lesson.timeline) : lesson.timeline;
            if (!Array.isArray(segments)) segments = [];
          } catch (e) {
            segments = [];
          }
        }

        let deletedSegment: any;
        if (payload.segmentId) {
          const initialLen = segments.length;
          deletedSegment = segments.find((s) => s.id === payload.segmentId);
          segments = segments.filter((s) => s.id !== payload.segmentId);
          if (segments.length === initialLen) {
            throw new Error(`Segment with ID ${payload.segmentId} was not found in lesson timeline`);
          }
        } else if (typeof payload.index === 'number') {
          if (payload.index < 0 || payload.index >= segments.length) {
            throw new Error(`Timeline index ${payload.index} out of bounds (length: ${segments.length})`);
          }
          deletedSegment = segments[payload.index];
          segments.splice(payload.index, 1);
        } else {
          throw new Error('Either segmentId or index must be specified');
        }

        const timelineStr = JSON.stringify(segments);
        db.prepare('UPDATE lessons SET timeline = ?, updated_at = ? WHERE id = ?').run(
          timelineStr,
          Date.now(),
          payload.lessonId,
        );

        await eventBus.publish({
          id: uuidv7(),
          type: 'lesson.timeline_updated',
          source: 'builtin.lesson',
          payload: { id: payload.lessonId, timeline: timelineStr },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { lessonId: payload.lessonId, deletedSegment, success: true };
      },
    });

    // 1.8 LESSON DELETE HANDLER
    const deleteLessonCmdType = 'lesson.delete';
    await actionRegistry.register({
      id: 'core-lesson-delete',
      commandType: deleteLessonCmdType,
      description: '删除课程。此为高风险操作。',
      capabilityRequired: 'lesson:delete',
      isHighRisk: true,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '要删除的课程 ID' },
        },
        required: ['lessonId'],
      },
    });

    await commandBus.registerHandler(deleteLessonCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const lessonId = payload.lessonId;

        const delTx = db.transaction(() => {
          // 1. 解除学生屏幕锁定引用
          try {
            db.prepare('UPDATE students SET locked_lesson_id = NULL WHERE locked_lesson_id = ?').run(lessonId);
          } catch {}

          // 2. 白板与学情进度
          db.prepare('DELETE FROM whiteboard_elements WHERE lesson_id = ?').run(lessonId);
          try {
            db.prepare('DELETE FROM student_lesson_progress WHERE lesson_id = ?').run(lessonId);
          } catch {}

          // 3. 考勤与排课 (先子后父)
          try {
            db.prepare(
              'DELETE FROM attendance WHERE schedule_id IN (SELECT id FROM schedules WHERE lesson_id = ?)',
            ).run(lessonId);
            db.prepare('DELETE FROM schedules WHERE lesson_id = ?').run(lessonId);
          } catch {}

          // 4. 作业与提交 (先子后父)
          try {
            db.prepare(
              'DELETE FROM assignment_submissions WHERE assignment_id IN (SELECT id FROM assignments WHERE lesson_id = ?)',
            ).run(lessonId);
            db.prepare('DELETE FROM assignments WHERE lesson_id = ?').run(lessonId);
            db.prepare(
              'DELETE FROM plugin_assignment_files WHERE assignment_id IN (SELECT id FROM plugin_assignments WHERE lesson_id = ?)',
            ).run(lessonId);
            db.prepare('DELETE FROM plugin_submissions WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM plugin_assignments WHERE lesson_id = ?').run(lessonId);
          } catch {}

          // 5. 课堂互动与互评体系
          try {
            db.prepare('DELETE FROM classroom_peer_rubric_dimensions WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM classroom_danmaku WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM classroom_peer_nominations WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM classroom_peer_badges WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM classroom_peer_reviews WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM classroom_peer_review_tasks WHERE lesson_id = ?').run(lessonId);
          } catch {}

          // 6. 随堂信息流、预设投票、随机点名与课件打分配置
          try {
            db.prepare('DELETE FROM classroom_feed WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM lesson_preset_polls WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM student_rollcalls WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM courseware_score_config WHERE lesson_id = ?').run(lessonId);
          } catch {}

          // 7. 互动课堂会话与子项
          try {
            const sessionRows = db.prepare('SELECT id FROM classroom_sessions WHERE lesson_id = ?').all(lessonId) as {
              id: string;
            }[];
            for (const s of sessionRows) {
              db.prepare(
                'DELETE FROM classroom_poll_votes WHERE poll_id IN (SELECT id FROM classroom_quick_polls WHERE session_id = ?)',
              ).run(s.id);
              db.prepare('DELETE FROM classroom_quick_polls WHERE session_id = ?').run(s.id);
              db.prepare('DELETE FROM classroom_buzzers WHERE session_id = ?').run(s.id);
              db.prepare('DELETE FROM classroom_exit_tickets WHERE session_id = ?').run(s.id);
              db.prepare('DELETE FROM classroom_pacing_signals WHERE session_id = ?').run(s.id);
            }
            db.prepare('DELETE FROM classroom_sessions WHERE lesson_id = ?').run(lessonId);
            db.prepare('DELETE FROM lesson_quiz_submissions WHERE lesson_id = ?').run(lessonId);
          } catch {}

          // 8. 课节主体删除
          db.prepare('DELETE FROM lessons WHERE id = ?').run(lessonId);
        });

        delTx();

        await eventBus.publish({
          id: uuidv7(),
          type: 'lesson.deleted',
          source: 'builtin.lesson',
          payload: { id: payload.lessonId },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { success: true };
      },
    });

    // 1.5 HELLO.SAY 示范命令（Issue #71）
    // 宿主内置的「问候插件」白板组件（src/features/whiteboard/widgets/HelloWorldWrapper.tsx）
    // 仍会派发 hello.say。原 ext-hello-world 示范插件已随「清理废弃插件」下线，
    // 导致该命令既无描述符也无 handler —— 落到 kernel 的 default-deny 被拒（旧行为 HTTP 500）。
    // 这里把描述符与 handler 补回核心插件：既维持「已注册命令必有 ActionDescriptor」的不变量，
    // 也消除 lesson_editor 页面的 500。
    const helloSayCmdType = 'hello.say';
    await actionRegistry.register({
      id: 'core-hello-say',
      commandType: helloSayCmdType,
      description: '示范命令：向指定用户发送一条问候（供内置「问候插件」白板组件调用）。',
      capabilityRequired: 'whiteboard:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '关联的课程 ID（可选）' },
          username: { type: 'STRING', description: '被问候的用户名' },
          shout: { type: 'BOOLEAN', description: '是否同时在白板上投射问候语（可选）' },
        },
        required: ['username'],
      },
    });
    await commandBus.registerHandler(helloSayCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const username = typeof payload?.username === 'string' && payload.username ? payload.username : 'World';
        return { success: true, greeting: `Hello, ${username}!`, timestamp: new Date().toISOString() };
      },
    });

    // 2. WHITEBOARD HANDLER
    const drawWhiteboardCmdType = 'whiteboard.draw';
    // 前端 renderElement 支持的元素类型白名单。
    // AI Agent 若使用不在列表中的 type，将被拒绝并引导至专用工具。
    const KNOWN_ELEMENT_TYPES = [
      'pen',
      'highlighter', // 自由绘制
      'rectangle',
      'circle', // 几何形状
      'text', // 文本
      'quiz',
      'rollcall',
      'timer', // 课堂互动（timer 为倒计时组件）
      'assignment', // 作业
      'hello-world',
      'html-applet',
      'learning_surface', // 统一内容 / 活动宿主（阶段 3）
      'code-sandbox',
      'math-graph',
      'presentation',
      'plugin', // 小组件
      'page_meta', // 分页与大纲元数据
    ];

    /**
     * plugin 元素的 payload 契约（Issue #370）。
     *
     * 挂件按「教师端 / 学生端」两个 widgetId 取组件，缺一个就会静默变成 undefined，
     * 对端只看到卡片永远停在「正在加载」。这里在写入前统一收口：
     * - `pluginId` 建议声明（仅用于 widgetId 同名时的消歧与日志定位），缺失只告警；
     *   历史上声明式 classroomTools 的 payload 普遍没写它，直接报错会打断存量插件；
     * - `teacherWidgetId` / `studentWidgetId` 至少一个，缺的一端用另一端补齐并告警（双端复用同一挂件）；
     * - 两端都缺直接抛错，让调用方在写的时候就知道漏了。
     */
    const normalizePluginElementData = (dataObj: Record<string, unknown>): void => {
      const pluginId = typeof dataObj.pluginId === 'string' ? dataObj.pluginId.trim() : '';
      if (!pluginId) {
        console.warn('[Whiteboard] plugin 元素未声明 pluginId，将只能按 widgetId 查找组件；建议补上 manifest id。');
      }
      const teacher = typeof dataObj.teacherWidgetId === 'string' ? dataObj.teacherWidgetId.trim() : '';
      const student = typeof dataObj.studentWidgetId === 'string' ? dataObj.studentWidgetId.trim() : '';
      if (!teacher && !student) {
        throw new Error(
          'plugin 元素必须至少声明 teacherWidgetId 或 studentWidgetId 之一，否则教师端 / 学生端都会停在加载态。',
        );
      }
      if (!teacher) {
        dataObj.teacherWidgetId = student;
        console.warn(`[Whiteboard] plugin 元素只声明了 studentWidgetId，已回退 teacherWidgetId="${student}"。`);
      } else if (!student) {
        dataObj.studentWidgetId = teacher;
        console.warn(`[Whiteboard] plugin 元素只声明了 teacherWidgetId，已回退 studentWidgetId="${teacher}"。`);
      }
    };

    /**
     * 合并 segmentId / page 元数据，并对 plugin 元素做双端 widgetId 校验。
     * 非 plugin 元素的 `data` 不是合法 JSON 时保持原样写入（历史行为）。
     */
    const buildElementData = (type: string, rawData: string, segmentId?: unknown, page?: unknown): string => {
      let dataObj: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(rawData);
        dataObj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
      } catch {
        if (type === 'plugin') {
          throw new Error(
            'plugin 元素的 data 必须是合法 JSON 字符串（例如 {"pluginId":"ext-x","teacherWidgetId":"w"}）。',
          );
        }
      }
      if (!dataObj) return rawData;
      if (segmentId && !dataObj.segmentId) dataObj.segmentId = segmentId;
      if (page !== undefined && dataObj.page === undefined) dataObj.page = page;
      else if (dataObj.page === undefined) dataObj.page = 0;
      if (type === 'plugin') normalizePluginElementData(dataObj);
      return JSON.stringify(dataObj);
    };

    /**
     * 校验白板元素类型是否合法。
     * 支持核心已知类型、插件命名空间图元（如 "plugin-id/item"）及插件注册表贡献图元。
     */
    const isAllowedElementType = (type: string): boolean => {
      if (!type || typeof type !== 'string') return false;
      if (KNOWN_ELEMENT_TYPES.includes(type)) return true;
      // 允许插件命名空间图元（包含 '/' 如 "openlearn-plugin-interactive-courseware/interactive-board"，或特定前缀）
      if (type.includes('/') || type.startsWith('plugin:') || type.startsWith('ext-') || type.startsWith('plugin-')) {
        return true;
      }
      // 检查插件宿主贡献点声明（editor.palette_item 与 whiteboard.renderer）
      try {
        const reg = (
          pluginHost as {
            getContributionRegistry?: () => {
              getBySlot: (
                slot: string,
              ) => Array<{ type?: string; id?: string; targetType?: string; elementType?: string }>;
            };
          }
        )?.getContributionRegistry?.();
        if (reg) {
          const paletteItems = reg.getBySlot('editor.palette_item') || [];
          if (paletteItems.some((item) => item.type === type || item.id === type)) return true;
          const renderers = reg.getBySlot('whiteboard.renderer') || [];
          if (renderers.some((item) => item.targetType === type || item.id === type || item.elementType === type)) {
            return true;
          }
        }
      } catch {}
      return false;
    };
    await actionRegistry.register({
      id: 'core-whiteboard-draw',
      commandType: drawWhiteboardCmdType,
      description:
        '在课程白板上绘制基础图形或文本。' +
        ' 支持：rectangle, circle, text, pen, highlighter。' +
        ' ⚠️ 创建测验请用 quiz.create 或 quiz_pro.create（自动处理题型格式）。' +
        ' 创建点名请用 rollcall 相关工具。',
      capabilityRequired: 'whiteboard:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '课程 ID' },
          type: {
            type: 'STRING',
            description:
              '元素类型。基础图形/文本直接使用；quiz/rollcall 请用专用工具。已知：' +
              KNOWN_ELEMENT_TYPES.filter((t) => !['quiz', 'rollcall', 'assignment'].includes(t)).join(', '),
          },
          data: { type: 'STRING', description: '元素配置的 JSON 字符串' },
          segmentId: { type: 'STRING', description: '关联的课堂环节 ID（可选）' },
          page: { type: 'NUMBER', description: '元素所属页码（可选，默认 0）' },
          // 内部使用：服务端把已废弃的 html-applet 转成 learning_surface 时预生成元素 id，
          // 保证 Surface.owner_id 与元素 id 一致。
          elementId: { type: 'STRING', description: '内部使用：预生成的元素 id（可选）' },
        },
        required: ['lessonId', 'type', 'data'],
      },
    });

    await commandBus.registerHandler(drawWhiteboardCmdType, {
      async execute(command) {
        const payload = command.payload as any;

        // 类型白名单校验：放行已知核心类型与插件贡献类型，拒绝未知类型并引导调用方使用正确工具
        if (!isAllowedElementType(payload.type)) {
          const hint =
            payload.type === 'quiz'
              ? ''
              : payload.type && (payload.type.includes('quiz') || payload.type.includes('question'))
                ? ` 提示：创建测验请使用 quiz.create 或 quiz_pro.create 工具。`
                : ` 已知类型：${KNOWN_ELEMENT_TYPES.join(', ')}，或插件扩展图元 (如 ext-xxx/yyy)。`;
          throw new Error(`不支持的元素类型 "${payload.type}"。${hint}`);
        }

        // 服务端把 html-applet 转成 learning_surface 时会预生成 id；其余调用方仍由这里生成。
        const elementId = typeof payload.elementId === 'string' && payload.elementId ? payload.elementId : uuidv7();

        // 方案 C：在 whiteboard.draw 层面补齐 segmentId 和 page 元数据。
        // 优先使用调用方显式传入的值，否则尝试从现有上下文中推导。
        // 这确保所有元素——无论通过插件、前端还是 AI Agent 创建——都携带正确的上下文信息。
        // segmentId / page 补齐 + plugin 元素双端 widgetId 校验（Issue #370）
        const dataStr = buildElementData(payload.type, payload.data, payload.segmentId, payload.page);

        const stmt = db.prepare(
          'INSERT INTO whiteboard_elements (id, lesson_id, type, data, created_at) VALUES (?, ?, ?, ?, ?)',
        );
        stmt.run(elementId, payload.lessonId, payload.type, dataStr, Date.now());

        await eventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_drawn',
          source: 'builtin.whiteboard',
          payload: { elementId, lessonId: payload.lessonId, type: payload.type },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { elementId };
      },
    });

    // 3. WHITEBOARD UPDATE HANDLER
    const updateWhiteboardCmdType = 'whiteboard.update';
    await actionRegistry.register({
      id: 'core-whiteboard-update',
      commandType: updateWhiteboardCmdType,
      description: '更新白板上已有的元素',
      capabilityRequired: 'whiteboard:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '课程 ID' },
          elementId: { type: 'STRING', description: '元素 ID' },
          data: { type: 'STRING', description: '元素配置的新 JSON 字符串' },
        },
        required: ['lessonId', 'elementId', 'data'],
      },
    });

    await commandBus.registerHandler(updateWhiteboardCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const stmt = db.prepare('UPDATE whiteboard_elements SET data = ? WHERE id = ? AND lesson_id = ?');
        stmt.run(payload.data, payload.elementId, payload.lessonId);

        await eventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_updated',
          source: 'builtin.whiteboard',
          payload: { elementId: payload.elementId, lessonId: payload.lessonId },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { success: true };
      },
    });

    // 4. WHITEBOARD DELETE HANDLER
    const deleteWhiteboardCmdType = 'whiteboard.delete';
    await actionRegistry.register({
      id: 'core-whiteboard-delete',
      commandType: deleteWhiteboardCmdType,
      description: '从白板中删除已有元素',
      capabilityRequired: 'whiteboard:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: 'ID of the lesson' },
          elementId: { type: 'STRING', description: 'ID of the element' },
        },
        required: ['lessonId', 'elementId'],
      },
    });

    await commandBus.registerHandler(deleteWhiteboardCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const stmt = db.prepare('DELETE FROM whiteboard_elements WHERE id = ? AND lesson_id = ?');
        stmt.run(payload.elementId, payload.lessonId);

        await eventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_deleted',
          source: 'builtin.whiteboard',
          payload: { elementId: payload.elementId, lessonId: payload.lessonId },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { success: true };
      },
    });

    // 5. WHITEBOARD CLEAR HANDLER
    const clearWhiteboardCmdType = 'whiteboard.clear';
    await actionRegistry.register({
      id: 'core-whiteboard-clear',
      commandType: clearWhiteboardCmdType,
      description: '清空指定课程白板上的所有元素',
      capabilityRequired: 'whiteboard:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: 'ID of the lesson' },
        },
        required: ['lessonId'],
      },
    });

    await commandBus.registerHandler(clearWhiteboardCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const stmt = db.prepare('DELETE FROM whiteboard_elements WHERE lesson_id = ?');
        stmt.run(payload.lessonId);

        await eventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.cleared',
          source: 'builtin.whiteboard',
          payload: { lessonId: payload.lessonId },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { success: true };
      },
    });

    // 4.5 WHITEBOARD QUERY HANDLER（P0-2）
    const queryWhiteboardCmdType = 'whiteboard.query';
    await actionRegistry.register({
      id: 'core-whiteboard-query',
      commandType: queryWhiteboardCmdType,
      description: '查询白板上的元素列表，可按类型、分段、页码过滤。用于插件了解当前白板状态后再决策。',
      capabilityRequired: 'whiteboard:read',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '课程 ID' },
          filter: {
            type: 'OBJECT',
            description: '可选过滤条件',
            properties: {
              type: { type: 'STRING', description: '按元素类型过滤（如 quiz, text）' },
              segmentId: { type: 'STRING', description: '按课堂环节过滤' },
              page: { type: 'NUMBER', description: '按页码过滤' },
            },
          },
        },
        required: ['lessonId'],
      },
    });

    await commandBus.registerHandler(queryWhiteboardCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const filter = payload.filter || {};

        let sql = 'SELECT id, lesson_id, type, data, created_at FROM whiteboard_elements WHERE lesson_id = ?';
        const params: any[] = [payload.lessonId];

        if (filter.type) {
          sql += ' AND type = ?';
          params.push(filter.type);
        }
        // segmentId / page 存储在 data JSON 中，SQLite 不支持 JSON 查询，
        // 这里先查全部再在 JS 中过滤。
        const rows = db.prepare(sql).all(...params) as any[];

        let results = rows;
        if (filter.segmentId || filter.page !== undefined) {
          results = rows.filter((row) => {
            try {
              const data = JSON.parse(row.data);
              if (filter.segmentId && data.segmentId !== filter.segmentId) return false;
              if (filter.page !== undefined && (data.page ?? 0) !== filter.page) return false;
              return true;
            } catch {
              return false;
            }
          });
        }

        return { elements: results, count: results.length };
      },
    });

    // 4.6 WHITEBOARD GET ELEMENT HANDLER（P0-2）
    const getElementCmdType = 'whiteboard.get_element';
    await actionRegistry.register({
      id: 'core-whiteboard-get-element',
      commandType: getElementCmdType,
      description: '获取白板上单个元素的详细信息',
      capabilityRequired: 'whiteboard:read',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '课程 ID' },
          elementId: { type: 'STRING', description: '元素 ID' },
        },
        required: ['lessonId', 'elementId'],
      },
    });

    await commandBus.registerHandler(getElementCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const row = db
          .prepare(
            'SELECT id, lesson_id, type, data, created_at FROM whiteboard_elements WHERE id = ? AND lesson_id = ?',
          )
          .get(payload.elementId, payload.lessonId) as any;
        if (!row) {
          throw new Error(`Element not found: ${payload.elementId}`);
        }
        return { element: row };
      },
    });

    // 4.7 WHITEBOARD BATCH DRAW HANDLER（P1-1）
    const batchDrawCmdType = 'whiteboard.batch_draw';
    await actionRegistry.register({
      id: 'core-whiteboard-batch-draw',
      commandType: batchDrawCmdType,
      description: '批量在白板上创建多个元素。单次事务、单次事件通知。适合 AI 批量出题等场景。',
      capabilityRequired: 'whiteboard:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '课程 ID' },
          elements: {
            type: 'ARRAY',
            description: '要创建的元素列表',
            items: {
              type: 'OBJECT',
              properties: {
                type: { type: 'STRING', description: `元素类型。已知类型：${KNOWN_ELEMENT_TYPES.join(', ')}` },
                data: { type: 'STRING', description: '元素配置的 JSON 字符串' },
                segmentId: { type: 'STRING', description: '关联的课堂环节 ID（可选）' },
                page: { type: 'NUMBER', description: '元素所属页码（可选，默认 0）' },
              },
              required: ['type', 'data'],
            },
          },
        },
        required: ['lessonId', 'elements'],
      },
    });

    await commandBus.registerHandler(batchDrawCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const elements = payload.elements as any[];
        if (!Array.isArray(elements) || elements.length === 0) {
          throw new Error('elements 必须是非空数组');
        }

        const elementIds: string[] = [];
        const insertStmt = db.prepare(
          'INSERT INTO whiteboard_elements (id, lesson_id, type, data, created_at) VALUES (?, ?, ?, ?, ?)',
        );

        // 单次事务批量插入
        const batchInsert = db.transaction(() => {
          for (const el of elements) {
            if (!isAllowedElementType(el.type)) {
              throw new Error(`不支持的元素类型 "${el.type}"。已知类型：${KNOWN_ELEMENT_TYPES.join(', ')}`);
            }
            const elementId = uuidv7();
            // 与 whiteboard.draw 共用同一份补齐 / 校验逻辑，批量路径也不能漏（Issue #370）
            const dataStr = buildElementData(el.type, el.data, el.segmentId, el.page);
            insertStmt.run(elementId, payload.lessonId, el.type, dataStr, Date.now());
            elementIds.push(elementId);
          }
        });

        batchInsert();

        // 单次事件通知，避免事件风暴
        await eventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.batch_drawn',
          source: 'builtin.whiteboard',
          payload: { elementIds, lessonId: payload.lessonId, count: elementIds.length },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { elementIds, count: elementIds.length };
      },
    });

    // 4.8 WHITEBOARD DUPLICATE HANDLER（P1-2）
    const duplicateCmdType = 'whiteboard.duplicate';
    await actionRegistry.register({
      id: 'core-whiteboard-duplicate',
      commandType: duplicateCmdType,
      description: '复制白板上的一个元素到新位置（可指定偏移量）',
      capabilityRequired: 'whiteboard:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          lessonId: { type: 'STRING', description: '课程 ID' },
          elementId: { type: 'STRING', description: '要复制的元素 ID' },
          offsetX: { type: 'NUMBER', description: 'X 轴偏移（默认 30）' },
          offsetY: { type: 'NUMBER', description: 'Y 轴偏移（默认 30）' },
        },
        required: ['lessonId', 'elementId'],
      },
    });

    await commandBus.registerHandler(duplicateCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const row = db
          .prepare(
            'SELECT id, lesson_id, type, data, created_at FROM whiteboard_elements WHERE id = ? AND lesson_id = ?',
          )
          .get(payload.elementId, payload.lessonId) as any;
        if (!row) {
          throw new Error(`Element not found: ${payload.elementId}`);
        }

        const offsetX = payload.offsetX ?? 30;
        const offsetY = payload.offsetY ?? 30;
        const newId = uuidv7();

        // 复制数据并偏移位置
        let dataStr = row.data;
        try {
          const dataObj = JSON.parse(dataStr);
          if (dataObj.x !== undefined) dataObj.x = (dataObj.x || 0) + offsetX;
          if (dataObj.y !== undefined) dataObj.y = (dataObj.y || 0) + offsetY;
          dataStr = JSON.stringify(dataObj);
        } catch {
          /* 保持原样 */
        }

        db.prepare(
          'INSERT INTO whiteboard_elements (id, lesson_id, type, data, created_at) VALUES (?, ?, ?, ?, ?)',
        ).run(newId, payload.lessonId, row.type, dataStr, Date.now());

        await eventBus.publish({
          id: uuidv7(),
          type: 'whiteboard.element_drawn',
          source: 'builtin.whiteboard',
          payload: { elementId: newId, lessonId: payload.lessonId, type: row.type },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { elementId: newId };
      },
    });

    // 6. PLUGIN INSTALL HANDLER
    const installPluginCmdType = 'plugin.install';
    await actionRegistry.register({
      id: 'core-plugin-install',
      commandType: installPluginCmdType,
      description: '安装自定义 JavaScript 插件源码。此为高风险操作。',
      capabilityRequired: 'plugin:write',
      isHighRisk: true,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          sourceCode: { type: 'STRING', description: '插件的完整 JavaScript 源代码' },
        },
        required: ['sourceCode'],
      },
    });

    await commandBus.registerHandler(installPluginCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const manifest = await pluginHost.installPlugin(payload.sourceCode);
        recordSecurityAudit('plugin.installed', {
          actorId: command.actorId,
          manifestId: manifest.id,
          via: 'source',
        });
        return { success: true, manifest };
      },
    });

    // 6.5. PLUGIN INSTALL ZIP HANDLER
    const installPluginZipCmdType = 'plugin.install_zip';
    await actionRegistry.register({
      id: 'core-plugin-install-zip',
      commandType: installPluginZipCmdType,
      description: '通过包含 index.js（或 plugin.js）和 manifest.json 的 ZIP 文件安装自定义插件',
      capabilityRequired: 'plugin:write',
      isHighRisk: true,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          base64Data: { type: 'STRING', description: 'ZIP 文件的 Base64 编码数据' },
          filename: { type: 'STRING', description: 'ZIP 文件名（可选）' },
        },
        required: ['base64Data'],
      },
    });

    await commandBus.registerHandler(installPluginZipCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const base64Content = payload.base64Data.replace(/^data:[^;]+;base64,/, '');
        const fileBuffer = Buffer.from(base64Content, 'base64');
        // R-4：命令天生持 Buffer（base64 已解码）—— 落临时文件后丢引用，
        // 安装链路只持路径；finally 保证临时文件不残留。
        let zipPath: string | undefined;
        try {
          zipPath = writeBufferToTempZip(fileBuffer);
          const installed = await distributionManager.installFromZip(zipPath, payload.executionMode);
          recordSecurityAudit('plugin.installed', {
            actorId: command.actorId,
            manifestId: installed.manifest?.id,
            pluginId: installed.pluginId,
            via: 'zip',
          });
          return { success: true, manifest: installed };
        } finally {
          removeTempZip(zipPath);
        }
      },
    });

    // 6.6 PLUGIN UPDATE ZIP HANDLER
    const updatePluginZipCmdType = 'plugin.update_zip';
    await actionRegistry.register({
      id: 'core-plugin-update-zip',
      commandType: updatePluginZipCmdType,
      description: '用新的 ZIP 包原地更新已安装插件（保留 UUID/配置/业务数据）',
      capabilityRequired: 'plugin:write',
      isHighRisk: true,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          base64Data: { type: 'STRING', description: 'ZIP 文件的 Base64 编码数据' },
          targetPluginId: {
            type: 'STRING',
            description: '目标插件 UUID 或 manifest.id（可选，缺省按 ZIP 内 manifest.id 匹配）',
          },
          executionMode: { type: 'STRING', description: 'worker | inline' },
          allowDowngrade: { type: 'BOOLEAN', description: '是否允许版本降级' },
        },
        required: ['base64Data'],
      },
    });

    await commandBus.registerHandler(updatePluginZipCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const base64Content = String(payload.base64Data || '').replace(/^data:[^;]+;base64,/, '');
        const fileBuffer = Buffer.from(base64Content, 'base64');
        // R-4：同 install_zip —— Buffer 落临时文件，安装链路只持路径
        let zipPath: string | undefined;
        try {
          zipPath = writeBufferToTempZip(fileBuffer);
          const result = await distributionManager.updateFromZip(zipPath, {
            targetPluginId: payload.targetPluginId,
            executionMode: payload.executionMode,
            allowDowngrade: !!payload.allowDowngrade,
          });
          return { success: true, ...result };
        } finally {
          removeTempZip(zipPath);
        }
      },
    });

    // 7. PLUGIN TOGGLE HANDLER
    const togglePluginCmdType = 'plugin.toggle';
    await actionRegistry.register({
      id: 'core-plugin-toggle',
      commandType: togglePluginCmdType,
      description: '切换已安装插件的状态（启用/禁用）。此为高风险操作。',
      capabilityRequired: 'plugin:write',
      isHighRisk: true,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          pluginId: {
            type: 'STRING',
            description: '插件的数据库 UUID 或 manifest.id 别名（如 ext-my-plugin），两者均可识别',
          },
        },
        required: ['pluginId'],
      },
    });

    await commandBus.registerHandler(togglePluginCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const newStatus = await pluginHost.togglePlugin(payload.pluginId);
        if (newStatus === 'active') {
          recordSecurityAudit('plugin.enabled', {
            actorId: command.actorId,
            pluginId: String(payload.pluginId || ''),
          });
        }
        return { success: true, status: newStatus };
      },
    });

    // 7.5. PLUGIN UNINSTALL HANDLER
    const uninstallPluginCmdType = 'plugin.uninstall';
    await actionRegistry.register({
      id: 'core-plugin-uninstall',
      commandType: uninstallPluginCmdType,
      description:
        '从系统中卸载插件。默认保留插件数据（表 / 迁移版本 / 存储键），可重装恢复；' +
        'dataPolicy="purge" 时会先导出 SQL 归档再删除数据并写审计，属高风险操作。',
      capabilityRequired: 'plugin:write',
      isHighRisk: true,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          pluginId: {
            type: 'STRING',
            description: '插件的数据库 UUID 或 manifest.id 别名（如 ext-my-plugin），两者均可识别',
          },
          dataPolicy: {
            type: 'STRING',
            description: 'keep（默认，保留数据）| purge（先导出归档再删除数据）',
          },
        },
        required: ['pluginId'],
      },
    });

    await commandBus.registerHandler(uninstallPluginCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const dataPolicy = payload?.dataPolicy === 'purge' ? 'purge' : 'keep';
        const result = await lifecycleManager.uninstallPlugin(payload.pluginId, {
          dataPolicy,
          actorId: command.actorId,
        });
        return { success: true, ...result };
      },
    });

    // 7.8. PLUGIN INFO HANDLER — 通过 UUID 或 manifest.id 别名查询插件详情
    const pluginInfoCmdType = 'plugin.info';
    await actionRegistry.register({
      id: 'core-plugin-info',
      commandType: pluginInfoCmdType,
      description: '查询指定插件的详细信息，支持通过数据库 UUID 或 manifest.id 别名（如 ext-my-plugin）进行查找',
      capabilityRequired: 'plugin:read',
      isHighRisk: false,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          pluginId: { type: 'STRING', description: '插件的数据库 UUID 或 manifest.id 别名' },
        },
        required: ['pluginId'],
      },
    });

    await commandBus.registerHandler(pluginInfoCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const rawId: string = payload.pluginId;
        // Resolve manifest ID alias → DB UUID (resolvePluginUuid is now public)
        const resolvedId = pluginHost.resolvePluginUuid(rawId);
        const row = db
          .prepare(
            "SELECT id, name, status, created_at, loader_version, execution_mode, manifest, json_extract(manifest, '$.id') as manifest_id, json_extract(manifest, '$.version') as version FROM plugins WHERE id = ?",
          )
          .get(resolvedId) as any;
        if (!row) throw new Error(`Plugin not found: ${rawId}`);
        // Issue IL0HAI：插件详情附带平台版本适配结论（前端展示 + 超范围警告）。
        // 清单解析失败时返回 null（无法判定），不把它误报成「不兼容」。
        const platformCompat: PlatformCompatVerdict | null = (() => {
          if (!row.manifest) return null;
          try {
            return evaluateManifestPlatformCompatibility(JSON.parse(row.manifest));
          } catch {
            return null;
          }
        })();
        return {
          id: row.id,
          manifestId: row.manifest_id,
          name: row.name,
          version: row.version,
          status: row.status,
          executionMode: row.execution_mode,
          loaderVersion: row.loader_version,
          createdAt: row.created_at,
          platformCompat,
        };
      },
    });

    // 8. USER LIST HANDLER
    const listUsersCmdType = 'user.list';
    await actionRegistry.register({
      id: 'core-user-list',
      commandType: listUsersCmdType,
      description: '列出所有已注册的教师和管理员账户',
      capabilityRequired: 'management:read',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          role: { type: 'STRING', description: '按角色筛选：administrator（管理员）或 teacher（教师）（可选）' },
        },
      },
    });

    await commandBus.registerHandler(listUsersCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        let query = 'SELECT id, username, role, name, status, created_at FROM users';
        const params: any[] = [];
        if (payload.role) {
          query += ' WHERE role = ?';
          params.push(payload.role);
        }
        query += ' ORDER BY created_at DESC';
        const users = db.prepare(query).all(...params);
        return users;
      },
    });

    // 9. USER CREATE HANDLER
    const createUserCmdType = 'user.create';
    await actionRegistry.register({
      id: 'core-user-create',
      commandType: createUserCmdType,
      description: '创建新的教师或管理员账户',
      capabilityRequired: 'management:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          username: { type: 'STRING', description: '用于登录的唯一用户名' },
          password: { type: 'STRING', description: '明文登录密码' },
          role: { type: 'STRING', description: '用户角色：administrator 或 teacher' },
          name: { type: 'STRING', description: '用户显示名称' },
          status: { type: 'STRING', description: '初始状态：active（启用）或 disabled（禁用）（可选）' },
        },
        required: ['username', 'password', 'role', 'name'],
      },
    });

    await commandBus.registerHandler(createUserCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const { username, password, role, name, status = 'active' } = payload;

        if (!username || !password || !role || !name) {
          throw new Error('username, password, role, and name are required');
        }

        const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
        if (existing) {
          throw new Error('Username is already taken');
        }

        const id = 'usr_' + crypto.randomBytes(6).toString('hex');
        // Issue #227：口令摘要改用 bcrypt —— SHA-256 无盐、无工作因子，
        // 库一旦泄露，爆破成本极低。与种子账号 / 名册入口保持同一口径。
        const hash = hashPassword(password);

        db.prepare(
          'INSERT INTO users (id, username, password_hash, role, name, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(id, username, hash, role, name, status, Date.now());

        await eventBus.publish({
          id: uuidv7(),
          type: 'user.created',
          source: 'builtin.user',
          payload: { id, username, role, name, status },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { success: true, id, username, role, name, status };
      },
    });

    // 10. USER UPDATE HANDLER
    const updateUserCmdType = 'user.update';
    await actionRegistry.register({
      id: 'core-user-update',
      commandType: updateUserCmdType,
      description: '更新已有用户账户的信息',
      capabilityRequired: 'management:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          userId: { type: 'STRING', description: '要更新的用户唯一 ID' },
          username: { type: 'STRING', description: '新用户名（可选）' },
          password: { type: 'STRING', description: '新明文密码（可选）' },
          role: { type: 'STRING', description: '新角色：administrator 或 teacher（可选）' },
          name: { type: 'STRING', description: '新显示名称（可选）' },
          status: { type: 'STRING', description: '新状态：active 或 disabled（可选）' },
        },
        required: ['userId'],
      },
    });

    await commandBus.registerHandler(updateUserCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const { userId, username, password, role, name, status } = payload;

        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as any;
        if (!user) {
          throw new Error(`User with ID ${userId} not found`);
        }

        if (username && username !== user.username) {
          const existing = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(username, userId);
          if (existing) {
            throw new Error('Username is already taken');
          }
        }

        const updates: string[] = [];
        const params: any[] = [];

        if (username !== undefined) {
          updates.push('username = ?');
          params.push(username);
        }
        if (password !== undefined && password !== '') {
          updates.push('password_hash = ?');
          // Issue #227：口令摘要改用 bcrypt —— SHA-256 无盐、无工作因子，
          // 库一旦泄露，爆破成本极低。与种子账号 / 名册入口保持同一口径。
          const hash = hashPassword(password);
          params.push(hash);
        }
        if (role !== undefined) {
          updates.push('role = ?');
          params.push(role);
        }
        if (name !== undefined) {
          updates.push('name = ?');
          params.push(name);
        }
        if (status !== undefined) {
          updates.push('status = ?');
          params.push(status);
        }

        if (updates.length === 0) {
          return { success: true, message: 'No fields updated' };
        }

        params.push(userId);
        const query = `UPDATE users SET ${updates.join(', ')} WHERE id = ?`;
        db.prepare(query).run(...params);

        await eventBus.publish({
          id: uuidv7(),
          type: 'user.updated',
          source: 'builtin.user',
          payload: { id: userId, username, role, name, status },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { success: true };
      },
    });

    // 11. USER DELETE HANDLER
    const deleteUserCmdType = 'user.delete';
    await actionRegistry.register({
      id: 'core-user-delete',
      commandType: deleteUserCmdType,
      description: '删除用户账户。此为高风险操作。',
      capabilityRequired: 'management:write',
      isHighRisk: true,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          userId: { type: 'STRING', description: '要删除的用户唯一 ID' },
        },
        required: ['userId'],
      },
    });

    await commandBus.registerHandler(deleteUserCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const { userId } = payload;

        const userToDelete = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as any;
        if (!userToDelete) {
          throw new Error(`User with ID ${userId} not found`);
        }

        if (userToDelete.role === 'administrator') {
          const adminCountObj = db
            .prepare('SELECT COUNT(*) as cnt FROM users WHERE role = ?')
            .get('administrator') as any;
          if (adminCountObj.cnt <= 1) {
            throw new Error('Cannot delete the only remaining administrator account');
          }
        }

        db.prepare('DELETE FROM users WHERE id = ?').run(userId);

        await eventBus.publish({
          id: uuidv7(),
          type: 'user.deleted',
          source: 'builtin.user',
          payload: { id: userId },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { success: true };
      },
    });

    // --- COURSEWARE UPLOAD HANDLER ---
    const uploadCoursewareCmdType = 'courseware.upload';

    /**
     * IL0AY5 P3-a：内容哈希命中已有课件时抛 409，前端据此提示「复用 or 仍然上传」。
     * 由调用方在**落盘前**调用，避免重复内容留下孤儿目录。
     */
    const assertCoursewareNotDuplicate = (contentHash: string | null, allowDuplicate: boolean) => {
      if (!contentHash || allowDuplicate) return;
      let duplicate:
        | {
            id: string;
            uuid: string;
            name: string;
            type: string;
            entry: string;
            uploader_name: string;
            created_at: number;
          }
        | undefined;
      try {
        duplicate = db
          .prepare(
            `SELECT id, uuid, name, type, entry, uploader_name, created_at
               FROM courseware
              WHERE content_sha256 = ?
              ORDER BY created_at ASC, id ASC
              LIMIT 1`,
          )
          .get(contentHash) as typeof duplicate;
      } catch {
        // 迁移 092 之前的库没有 content_sha256 列：跳过去重，保持旧行为
        return;
      }
      if (!duplicate) return;
      const error = new Error(
        `已存在相同内容的课件「${duplicate.name}」，可复用已有课件，或选择仍然上传一份新副本`,
      ) as Error & { status: number; code: string; duplicate?: unknown };
      error.status = 409;
      error.code = 'COURSEWARE_DUPLICATE';
      error.duplicate = {
        id: duplicate.id,
        uuid: duplicate.uuid,
        name: duplicate.name,
        type: duplicate.type,
        entry: duplicate.entry,
        uploaderName: duplicate.uploader_name || '',
        createdAt: duplicate.created_at,
      };
      throw error;
    };

    await actionRegistry.register({
      id: 'core-courseware-upload',
      commandType: uploadCoursewareCmdType,
      description: '上传单个 HTML 页面或 ZIP 交互式课件包（相同内容默认拦截，需显式允许重复）',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING', description: '课件名称' },
          filename: { type: 'STRING', description: '上传文件的文件名' },
          base64Data: { type: 'STRING', description: '文件的 Base64 数据（可带 data:URI 前缀）' },
          allowDuplicate: {
            type: 'BOOLEAN',
            description: '命中相同内容时仍然上传（默认 false，返回 409 COURSEWARE_DUPLICATE）',
          },
          policy: {
            type: 'OBJECT',
            description:
              '导入期课件策略（IL0P8S）：与系统设置「课件策略」同语义。不传则按系统默认值（自动提交 off + 网络 self）落地',
            properties: {
              autoSubmit: { type: 'STRING', description: '自动提交："on" 或 "off"（默认 off）' },
              network: { type: 'STRING', description: '网络范围："self" 或 "https"（默认 self）' },
            },
          },
          confirmEscalation: {
            type: 'BOOLEAN',
            description:
              'network 为 "https" 时必须显式传 true（放开外网会让学生作答数据离开本平台，与批量策略接口同口径）',
          },
        },
        required: ['name', 'filename', 'base64Data'],
      },
    });

    await commandBus.registerHandler(uploadCoursewareCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const { name, filename, base64Data, allowDuplicate, policy, confirmEscalation } = payload;

        // IL0P8S：导入期策略。**必须在落盘前**完成校验 —— 非法值、
        // 未显式确认的「放开 https」都要在写文件之前失败，避免留下孤儿目录。
        const importPolicy = resolveCoursewareImportPolicy(policy, confirmEscalation);

        // IL00IP：上传者快照在这里算一次，四个分支（HTML / ZIP / 两个 AI 派生版本）共用。
        const uploaderId = actorUserId(command.actorId);
        const uploaderName = resolveUploaderName(db, uploaderId);

        const ext = path.extname(filename).toLowerCase();
        if (ext !== '.html' && ext !== '.htm' && ext !== '.zip') {
          throw new Error('Only .html, .htm and .zip files are supported for courseware');
        }

        const uuid = uuidv7();
        const storageDir = path.resolve(resolveDataDir(), 'storage', 'courseware', uuid);

        const base64Content = base64Data.replace(/^data:[^;]+;base64,/, '');
        const fileBuffer = Buffer.from(base64Content, 'base64');

        if (ext === '.html' || ext === '.htm') {
          // IL0AY5 P3-a：命中同一内容就提示复用，避免再落一份重复副本。
          const contentHash = hashCoursewareFile(filename, fileBuffer);
          assertCoursewareNotDuplicate(contentHash, Boolean(allowDuplicate));
          if (!fs.existsSync(storageDir)) {
            fs.mkdirSync(storageDir, { recursive: true });
          }
          // SEC-FIX: 严格剥离路径穿越前缀（支持 posix 与 win32 斜杠），并强制校验目标路径位于 storageDir 沙箱目录内
          const storageDirWithSep = path.resolve(storageDir) + path.sep;
          const entryName = path.basename(filename.replace(/\\/g, '/'));
          if (!entryName || entryName === '.' || entryName === '..') {
            throw new Error('Invalid courseware filename');
          }
          const destPath = path.resolve(storageDir, entryName);
          if (!destPath.startsWith(storageDirWithSep)) {
            throw new Error(`Path traversal attempt in HTML courseware upload: ${filename}`);
          }
          fs.writeFileSync(destPath, fileBuffer);
          if (entryName !== 'index.html') {
            const indexDestPath = path.resolve(storageDir, 'index.html');
            fs.writeFileSync(indexDestPath, fileBuffer);
          }

          // 单 HTML 无清单文件，协议固定为 html；仍写旁车，保证 list/渲染口径一致。
          const protocol = resolveProtocolForStorageDir(storageDir);
          writeProtocolSidecar(storageDir, protocol);

          const coursewareId = 'cw_' + crypto.randomBytes(8).toString('hex');
          // IL0P8S：建行与落策略在同一事务里 —— 课件一出现就带着策略。
          insertCoursewareWithImportPolicy(db, coursewareId, importPolicy, () =>
            insertCoursewareRow(db, {
              id: coursewareId,
              uuid,
              name,
              type: 'html',
              entry: entryName,
              createdAt: Date.now(),
              originalName: filename,
              sizeBytes: fileBuffer.length,
              uploaderId,
              uploaderName,
              contentHash,
            }),
          );

          // 同步登记到系统资源库（原生表，随平台持久化，不受插件卸载影响）
          try {
            const resId = 'res_' + crypto.randomBytes(8).toString('hex');
            db.prepare('INSERT INTO system_resources (id, name, type, content, created_at) VALUES (?, ?, ?, ?, ?)').run(
              resId,
              name,
              'html',
              fileBuffer.toString('utf-8'),
              Date.now(),
            );
          } catch (resErr) {
            console.error('[builtin.courseware] 登记 system_resources 失败:', resErr);
          }

          await eventBus.publish({
            id: uuidv7(),
            type: 'courseware.uploaded',
            source: 'builtin.courseware',
            payload: { id: coursewareId, uuid, name, entry: entryName, protocol },
            timestamp: Date.now(),
            correlationId: command.id,
          });

          // Let's check for AI version injection
          try {
            const htmlContent = fileBuffer.toString('utf-8');
            if (!hasDataSubmission(htmlContent) && hasScoreDisplay(htmlContent)) {
              const modified = await injectScoreSubmissionUsingAI(db, htmlContent);
              if (modified && modified !== htmlContent) {
                const newUuid = uuidv7();
                const newCwId = 'cw_' + crypto.randomBytes(8).toString('hex');
                const newStorageDir = path.resolve(resolveDataDir(), 'storage', 'courseware', newUuid);
                fs.mkdirSync(newStorageDir, { recursive: true });
                fs.writeFileSync(path.join(newStorageDir, entryName), modified);
                if (entryName !== 'index.html') {
                  fs.writeFileSync(path.join(newStorageDir, 'index.html'), modified);
                }
                writeProtocolSidecar(newStorageDir, protocol);

                // 派生版本继承导入期策略：它和源课件是同一份课件的两个版本。
                insertCoursewareWithImportPolicy(db, newCwId, importPolicy, () =>
                  insertCoursewareRow(db, {
                    id: newCwId,
                    uuid: newUuid,
                    name: `[自动提交版] ${name}`,
                    type: 'html',
                    entry: entryName,
                    createdAt: Date.now() + 10,
                    originalName: filename,
                    sizeBytes: Buffer.byteLength(modified, 'utf8'),
                    uploaderId,
                    uploaderName,
                    // 派生版本内容已注入自动提交，与源课件不同；仍写哈希供后续分组使用。
                    contentHash: hashCoursewareFile(entryName, Buffer.from(modified, 'utf8')),
                  }),
                );

                await eventBus.publish({
                  id: uuidv7(),
                  type: 'courseware.uploaded',
                  source: 'builtin.courseware',
                  payload: { id: newCwId, uuid: newUuid, name: `[自动提交版] ${name}`, entry: entryName, protocol },
                  timestamp: Date.now() + 10,
                  correlationId: command.id,
                });
              }
            }
          } catch (aiErr) {
            console.error('Failed to create AI auto-submit version for html upload:', aiErr);
          }

          return { success: true, id: coursewareId, uuid, name, entry: entryName, protocol, policy: importPolicy };
        } else {
          // Zip file unzipping - using direct load since JSZip is required
          const JSZip = (await import('jszip')).default;
          const zip = new JSZip();
          let loadedZip;
          try {
            loadedZip = await zip.loadAsync(fileBuffer);
          } catch (zipErr: any) {
            throw new Error('Failed to parse ZIP archive: ' + zipErr.message);
          }

          const storageDirWithSep = path.resolve(storageDir) + path.sep;
          const MAX_ZIP_UNCOMPRESSED_SIZE = Number(process.env.OPENLEARN_MAX_ZIP_SIZE) || 300 * 1024 * 1024; // 300MB
          const MAX_ZIP_FILE_COUNT = 2000;

          // SEC-04: 第一阶段预检 Zip Bomb（未压缩总尺寸与文件总数）
          let totalUncompressedBytes = 0;
          let fileCount = 0;
          for (const [_pathKey, file] of Object.entries(loadedZip.files)) {
            const fileObj = file as any;
            if (!fileObj.dir) {
              fileCount++;
              if (fileCount > MAX_ZIP_FILE_COUNT) {
                throw new Error(`ZIP archive contains too many files (max: ${MAX_ZIP_FILE_COUNT})`);
              }
              const uncompressedSize = fileObj._data?.uncompressedSize ?? 0;
              totalUncompressedBytes += uncompressedSize;
              if (totalUncompressedBytes > MAX_ZIP_UNCOMPRESSED_SIZE) {
                throw new Error(
                  `ZIP uncompressed size exceeds limit of ${Math.round(MAX_ZIP_UNCOMPRESSED_SIZE / (1024 * 1024))}MB`,
                );
              }
            }
          }

          // IL0AY5 P3-a：先在内存里算树哈希，命中重复就不落盘，避免留下孤儿目录。
          const hashEntries: Array<{ path: string; content: Buffer }> = [];
          for (const [relativePath, file] of Object.entries(loadedZip.files)) {
            if (file.dir) continue;
            hashEntries.push({ path: relativePath, content: await file.async('nodebuffer') });
          }
          const contentHash = hashCoursewareZipEntries(hashEntries);
          assertCoursewareNotDuplicate(contentHash, Boolean(allowDuplicate));

          // Write files to storage
          const files: string[] = [];
          for (const [relativePath, file] of Object.entries(loadedZip.files)) {
            const fileObj = file as any;
            if (!fileObj.dir) {
              const destPath = path.resolve(storageDir, relativePath);
              if (!destPath.startsWith(storageDirWithSep)) {
                throw new Error('Directory traversal attempt detected in ZIP archive');
              }
              const parentDir = path.dirname(destPath);
              if (!fs.existsSync(parentDir)) {
                fs.mkdirSync(parentDir, { recursive: true });
              }
              const fileContent = await fileObj.async('nodebuffer');
              fs.writeFileSync(destPath, fileContent);
              files.push(relativePath);
            }
          }

          // 解包后识别协议（imsmanifest.xml / tincan.xml / activity.json / h5p.json），
          // 写入旁车供渲染与列表复用；不改变 courseware.type（仍是 html/folder 二态）。
          const protocol = resolveProtocolForStorageDir(storageDir);
          writeProtocolSidecar(storageDir, protocol);

          // Candidates scan
          const primaryCandidates = files.filter((f) => {
            const base = path.basename(f).toLowerCase();
            return base === 'index.html' || base === 'index.htm' || base === 'main.html' || base === 'lesson.html';
          });

          let entry = '';
          if (primaryCandidates.length === 1) {
            entry = primaryCandidates[0];
          } else if (primaryCandidates.length > 1) {
            const rootIndex = primaryCandidates.find((f) => f.toLowerCase() === 'index.html');
            if (rootIndex) {
              entry = rootIndex;
            }
          }

          const allHtmlCandidates = files.filter((f) => {
            const extName = path.extname(f).toLowerCase();
            return extName === '.html' || extName === '.htm';
          });

          if (!entry) {
            if (allHtmlCandidates.length === 1) {
              entry = allHtmlCandidates[0];
            }
          }

          if (entry) {
            const coursewareId = 'cw_' + crypto.randomBytes(8).toString('hex');
            // IL0P8S：建行与落策略在同一事务里 —— 课件一出现就带着策略。
            insertCoursewareWithImportPolicy(db, coursewareId, importPolicy, () =>
              insertCoursewareRow(db, {
                id: coursewareId,
                uuid,
                name,
                type: 'folder',
                entry,
                createdAt: Date.now(),
                originalName: filename,
                // 解包后写入磁盘的字节总和即预检阶段累加的 uncompressedSize。
                sizeBytes: totalUncompressedBytes,
                uploaderId,
                uploaderName,
                contentHash,
              }),
            );

            // 同步登记到系统资源库（folder 型：文件数组 JSON，二进制走 base64）
            try {
              const resFiles: any[] = [];
              for (const [relativePath, file] of Object.entries(loadedZip.files)) {
                const fileObj = file as any;
                if (!fileObj.dir) {
                  const buf: Buffer = await fileObj.async('nodebuffer');
                  const isBinary = /\.(png|jpe?g|gif|webp|ico|mp3|wav|mp4|woff2?|ttf|otf|eot)$/i.test(relativePath);
                  resFiles.push({
                    path: relativePath,
                    content: isBinary ? buf.toString('base64') : buf.toString('utf-8'),
                  });
                }
              }
              const resId = 'res_' + crypto.randomBytes(8).toString('hex');
              db.prepare(
                'INSERT INTO system_resources (id, name, type, content, created_at) VALUES (?, ?, ?, ?, ?)',
              ).run(resId, name, 'folder', JSON.stringify(resFiles), Date.now());
            } catch (resErr) {
              console.error('[builtin.courseware] 登记 system_resources 失败:', resErr);
            }

            await eventBus.publish({
              id: uuidv7(),
              type: 'courseware.uploaded',
              source: 'builtin.courseware',
              payload: { id: coursewareId, uuid, name, entry, protocol },
              timestamp: Date.now(),
              correlationId: command.id,
            });

            // Check for AI version injection
            try {
              const entryPath = path.join(storageDir, entry);
              if (fs.existsSync(entryPath)) {
                const htmlContent = fs.readFileSync(entryPath, 'utf-8');
                if (!hasDataSubmission(htmlContent) && hasScoreDisplay(htmlContent)) {
                  const modified = await injectScoreSubmissionUsingAI(db, htmlContent);
                  if (modified && modified !== htmlContent) {
                    const newUuid = uuidv7();
                    const newCwId = 'cw_' + crypto.randomBytes(8).toString('hex');
                    const newStorageDir = path.resolve(resolveDataDir(), 'storage', 'courseware', newUuid);
                    copyFolderSync(storageDir, newStorageDir);
                    fs.writeFileSync(path.join(newStorageDir, entry), modified);
                    writeProtocolSidecar(newStorageDir, protocol);

                    // 派生版本继承导入期策略：它和源课件是同一份课件的两个版本。
                    insertCoursewareWithImportPolicy(db, newCwId, importPolicy, () =>
                      insertCoursewareRow(db, {
                        id: newCwId,
                        uuid: newUuid,
                        name: `[自动提交版] ${name}`,
                        type: 'folder',
                        entry,
                        createdAt: Date.now() + 10,
                        originalName: filename,
                        sizeBytes: totalUncompressedBytes,
                        uploaderId,
                        uploaderName,
                        // 复制目录后只替换了入口页，哈希必须按新目录重算。
                        contentHash: hashCoursewareDirectory(newStorageDir),
                      }),
                    );

                    await eventBus.publish({
                      id: uuidv7(),
                      type: 'courseware.uploaded',
                      source: 'builtin.courseware',
                      payload: { id: newCwId, uuid: newUuid, name: `[自动提交版] ${name}`, entry, protocol },
                      timestamp: Date.now() + 10,
                      correlationId: command.id,
                    });
                  }
                }
              }
            } catch (aiErr) {
              console.error('Failed to create AI auto-submit version for zip auto-confirm:', aiErr);
            }

            return { success: true, id: coursewareId, uuid, name, entry, protocol, policy: importPolicy };
          } else {
            if (allHtmlCandidates.length === 0) {
              throw new Error('No HTML entry page found in ZIP archive');
            }
            return {
              success: true,
              need_select_entry: true,
              candidates: allHtmlCandidates,
              uuid,
              name,
              protocol,
              // ZIP 尚未建行：策略随这次上传的请求带下去，在 confirm 落库时生效。
              policy: importPolicy,
            };
          }
        }
      },
    });

    // --- COURSEWARE CONFIRM ENTRY HANDLER ---
    const confirmCoursewareCmdType = 'courseware.confirm';
    await actionRegistry.register({
      id: 'core-courseware-confirm',
      commandType: confirmCoursewareCmdType,
      description: '确认选择 ZIP 课件包的入口页面',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          uuid: { type: 'STRING', description: '上传课件的已生成 UUID' },
          name: { type: 'STRING', description: '课件名称' },
          entry: { type: 'STRING', description: '选定的入口 HTML 文件路径' },
          policy: {
            type: 'OBJECT',
            description:
              '导入期课件策略（IL0P8S）：ZIP 多入口时随上传请求一起带下来，在建行时生效；不传则按系统默认值落地',
            properties: {
              autoSubmit: { type: 'STRING', description: '自动提交："on" 或 "off"（默认 off）' },
              network: { type: 'STRING', description: '网络范围："self" 或 "https"（默认 self）' },
            },
          },
          confirmEscalation: {
            type: 'BOOLEAN',
            description:
              'network 为 "https" 时必须显式传 true（放开外网会让学生作答数据离开本平台，与批量策略接口同口径）',
          },
        },
        required: ['uuid', 'name', 'entry'],
      },
    });

    await commandBus.registerHandler(confirmCoursewareCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const { uuid, name, entry, policy, confirmEscalation } = payload;

        // IL0P8S：策略随上传请求带下来，在建行的同一事务里生效（不再二次询问）。
        const importPolicy = resolveCoursewareImportPolicy(policy, confirmEscalation);

        const coursewareId = 'cw_' + crypto.randomBytes(8).toString('hex');
        const storageDir = path.resolve(resolveDataDir(), 'storage', 'courseware', uuid);
        insertCoursewareWithImportPolicy(db, coursewareId, importPolicy, () =>
          db
            .prepare('INSERT INTO courseware (id, uuid, name, type, entry, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(coursewareId, uuid, name, 'folder', entry, Date.now()),
        );
        // IL0AY5 P3-a：ZIP 上传阶段已做过重复拦截，这里只需把已落盘内容树的哈希写回。
        // 迁移 092 之前的库没有该列，忽略即可（与上传链路同一降级口径）。
        try {
          db.prepare('UPDATE courseware SET content_sha256 = ? WHERE id = ?').run(
            hashCoursewareDirectory(storageDir),
            coursewareId,
          );
        } catch {
          /* 旧库无 content_sha256 列 */
        }

        const protocol = resolveProtocolForStorageDir(storageDir);
        writeProtocolSidecar(storageDir, protocol);

        await eventBus.publish({
          id: uuidv7(),
          type: 'courseware.confirmed',
          source: 'builtin.courseware',
          payload: { id: coursewareId, uuid, name, entry, protocol },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        // Check for AI version injection
        try {
          const entryPath = path.join(storageDir, entry);
          if (fs.existsSync(entryPath)) {
            const htmlContent = fs.readFileSync(entryPath, 'utf-8');
            if (!hasDataSubmission(htmlContent) && hasScoreDisplay(htmlContent)) {
              const modified = await injectScoreSubmissionUsingAI(db, htmlContent);
              if (modified && modified !== htmlContent) {
                const newUuid = uuidv7();
                const newCwId = 'cw_' + crypto.randomBytes(8).toString('hex');
                const newStorageDir = path.resolve(resolveDataDir(), 'storage', 'courseware', newUuid);
                copyFolderSync(storageDir, newStorageDir);
                fs.writeFileSync(path.join(newStorageDir, entry), modified);
                writeProtocolSidecar(newStorageDir, protocol);

                // 派生版本继承导入期策略。
                insertCoursewareWithImportPolicy(db, newCwId, importPolicy, () =>
                  db
                    .prepare(
                      'INSERT INTO courseware (id, uuid, name, type, entry, created_at) VALUES (?, ?, ?, ?, ?, ?)',
                    )
                    .run(newCwId, newUuid, `[自动提交版] ${name}`, 'folder', entry, Date.now() + 10),
                );
                try {
                  db.prepare('UPDATE courseware SET content_sha256 = ? WHERE id = ?').run(
                    hashCoursewareDirectory(newStorageDir),
                    newCwId,
                  );
                } catch {
                  /* 旧库无 content_sha256 列 */
                }

                await eventBus.publish({
                  id: uuidv7(),
                  type: 'courseware.confirmed',
                  source: 'builtin.courseware',
                  payload: { id: newCwId, uuid: newUuid, name: `[自动提交版] ${name}`, entry, protocol },
                  timestamp: Date.now() + 10,
                  correlationId: command.id,
                });
              }
            }
          }
        } catch (aiErr) {
          console.error('Failed to create AI auto-submit version for manual confirm:', aiErr);
        }

        return { success: true, id: coursewareId, uuid, name, entry, protocol, policy: importPolicy };
      },
    });

    // --- COURSEWARE SUBMIT ATTEMPT HANDLER ---
    const submitAttemptCmdType = 'courseware.submit_attempt';
    await actionRegistry.register({
      id: 'core-courseware-submit-attempt',
      commandType: submitAttemptCmdType,
      description: '提交或记录学生课件运行的进度/结果',
      capabilityRequired: 'student:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          attemptId: { type: 'STRING', description: '尝试 ID' },
          score: { type: 'NUMBER', description: '分数（满分 100）' },
          comment: { type: 'STRING', description: 'LMS 或教师评语' },
          completion: { type: 'NUMBER', description: '完成状态（0 到 1）' },
          status: { type: 'STRING', description: '尝试状态：active（进行中）或 completed（已完成）' },
          extra: { type: 'OBJECT', description: '额外参数' },
        },
        required: ['attemptId'],
      },
    });

    await commandBus.registerHandler(submitAttemptCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const { attemptId, score, comment, completion, status, extra = {} } = payload;

        // 完成度统一收敛为 0~1 比率（0.85 / 85 不再混存）
        const normalizedCompletion = normalizeCompletionRatio(completion);

        // 成绩来源：课件包协议（SCORM / xAPI / H5P / html）+ 上报方自报（适配器会带 protocol）
        let protocolSource: string;
        let coursewareId: string | null = null;
        try {
          const cw = db
            .prepare(
              'SELECT cw.id AS coursewareId, cw.uuid FROM courseware_attempt a JOIN courseware cw ON a.courseware_id = cw.id WHERE a.id = ?',
            )
            .get(attemptId) as { coursewareId?: string; uuid?: string } | undefined;
          coursewareId = cw?.coursewareId || null;
          const cwProtocol = cw?.uuid
            ? resolveProtocolForStorageDir(path.resolve(resolveDataDir(), 'storage', 'courseware', cw.uuid))
            : 'html';
          const reportedProtocol =
            extra && typeof extra === 'object' && !Array.isArray(extra)
              ? (extra as Record<string, unknown>).protocol
              : undefined;
          protocolSource = toSubmissionProtocolSource(cwProtocol, reportedProtocol);
        } catch {
          protocolSource = 'official-lms';
        }

        // 满分校验（阶段 B）：命令直达路径也必须按 raw_full_score 拒绝越界原始分，
        // 不能只依赖 HTTP 服务层，否则插件/内部调用可绕过。
        if (score !== undefined && score !== null) {
          const numericScore = parseFloat(score);
          let cap: number;
          try {
            cap = resolveScoreConfig(db as any, coursewareId).config.raw_full_score;
          } catch {
            cap = 100;
          }
          if (!Number.isFinite(cap) || cap <= 0) cap = 100;
          if (
            typeof score === 'boolean' ||
            !Number.isFinite(numericScore) ||
            numericScore < 0 ||
            numericScore > cap + 1e-6
          ) {
            const err: any = new Error(`Invalid score: must be a finite number in [0, ${cap}] (raw_full_score)`);
            err.status = 400;
            throw err;
          }
        }

        const mergedExtra = {
          ...(extra && typeof extra === 'object' && !Array.isArray(extra) ? extra : {}),
          protocol: protocolSource,
        };

        // 0. 幂等：宿主因网络失败重试同一条上报时，不重复写入流水与成绩。
        //    协议 v2 的 SDK 为每条消息生成 messageId，由宿主透传到 extra。
        const idempotencyKey =
          typeof (mergedExtra as Record<string, unknown>).messageId === 'string'
            ? ((mergedExtra as Record<string, unknown>).messageId as string)
            : '';
        if (idempotencyKey) {
          try {
            const duplicate = db
              .prepare(
                "SELECT 1 FROM submission_raw WHERE attempt_id = ? AND json_extract(payload_json, '$.messageId') = ? LIMIT 1",
              )
              .get(attemptId, idempotencyKey);
            if (duplicate) return { success: true, duplicate: true };
          } catch {
            // JSON1 不可用等边缘情况：继续按正常路径落库
          }
        }

        // 1. Log to raw submission
        const rawId = 'raw_' + crypto.randomBytes(8).toString('hex');
        db.prepare(
          'INSERT INTO submission_raw (id, attempt_id, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)',
        ).run(
          rawId,
          attemptId,
          'submit_lms',
          JSON.stringify({
            score,
            comment,
            completion: normalizedCompletion,
            status,
            ...mergedExtra,
          }),
          Date.now(),
        );

        // 2. Update status of the attempt
        if (status === 'completed') {
          db.prepare('UPDATE courseware_attempt SET finished_at = ?, status = ? WHERE id = ?').run(
            Date.now(),
            'completed',
            attemptId,
          );
        }

        // 3. 原生成绩归集：不再简单取「最后一次」，而是按课件配置的策略
        //    （LATEST / MAX / AVERAGE / FIRST）从 submission_raw 的分数样本历史中算出官方成绩。
        let aggregation: ScoreAggregation | null = null;
        try {
          const attemptRow = db
            .prepare('SELECT courseware_id FROM courseware_attempt WHERE id = ?')
            .get(attemptId) as any;
          aggregation = aggregateAttemptScore(db as any, attemptId, {
            coursewareId: attemptRow?.courseware_id ?? null,
          });
        } catch (aggErr) {
          console.warn('[courseware.submit_attempt] score aggregation failed, fallback to latest score:', aggErr);
        }
        const aggregatedScore = aggregation && aggregation.finalScore !== null ? aggregation.finalScore : null;
        const aggregationExtra = aggregation ? { score_aggregation: describeAggregation(aggregation) } : {};

        // 4. 写入官方成绩
        const existing = db.prepare('SELECT * FROM submission_result WHERE attempt_id = ?').get(attemptId) as any;
        if (!existing) {
          db.prepare(
            'INSERT INTO submission_result (id, attempt_id, score, comment, completion, extra_json) VALUES (?, ?, ?, ?, ?, ?)',
          ).run(
            'res_' + crypto.randomBytes(8).toString('hex'),
            attemptId,
            aggregatedScore !== null ? aggregatedScore : score !== undefined ? score : null,
            comment || null,
            normalizedCompletion,
            JSON.stringify({ ...mergedExtra, ...aggregationExtra }),
          );
        } else {
          const finalScore = aggregatedScore !== null ? aggregatedScore : score !== undefined ? score : existing.score;
          const finalComment = comment || existing.comment;
          const finalCompletion = normalizedCompletion !== null ? normalizedCompletion : existing.completion;

          let previousExtra: Record<string, unknown> = {};
          try {
            previousExtra = JSON.parse(existing.extra_json || '{}');
          } catch (e) {}
          const resultExtra = { ...previousExtra, ...mergedExtra, ...aggregationExtra };

          db.prepare(
            'UPDATE submission_result SET score = ?, comment = ?, completion = ?, extra_json = ? WHERE attempt_id = ?',
          ).run(finalScore, finalComment, finalCompletion, JSON.stringify(resultExtra), attemptId);
        }

        await eventBus.publish({
          id: uuidv7(),
          type: 'courseware.attempt_submitted',
          source: 'builtin.courseware',
          payload: { attemptId, score, comment, completion, status },
          timestamp: Date.now(),
          correlationId: command.id,
        });

        return { success: true };
      },
    });

    // --- COURSEWARE SCORE CONFIG HANDLERS（原生成绩归集策略） ---
    const getScoreConfigCmdType = 'courseware.get_score_config';
    await actionRegistry.register({
      id: 'core-courseware-get-score-config',
      commandType: getScoreConfigCmdType,
      description: '读取互动课件的成绩归集配置（策略 / 字段 / 满分 / 权重）',
      capabilityRequired: 'lesson:read',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          coursewareId: { type: 'STRING', description: "课件 ID（省略或传 '*' 时读取全局默认配置）" },
        },
      },
    });

    await commandBus.registerHandler(getScoreConfigCmdType, {
      async execute(command) {
        const payload = (command.payload || {}) as any;
        const resolved = resolveScoreConfig(db as any, payload.coursewareId ?? payload.courseware_id ?? null);
        return { success: true, source: resolved.source, ...resolved.config };
      },
    });

    const saveScoreConfigCmdType = 'courseware.save_score_config';
    await actionRegistry.register({
      id: 'core-courseware-save-score-config',
      commandType: saveScoreConfigCmdType,
      description: '保存互动课件的成绩归集配置',
      capabilityRequired: 'lesson:write',
      // 不暴露给 AI Agent：本命令会改写成绩计算规则（满分 / 权重 / 多次尝试取哪次 /
      // 自动录入门槛），属于教师必须显式确认的评分口径，不应由 agent 自主决策。
      // 注意 `isHighRisk` 管不了这件事 —— 它只决定是否需要人工审批，
      // 不影响该命令是否出现在 getAgentTools() 的 functionDeclarations 中。
      exposeToAgent: false,
      inputSchema: {
        type: 'OBJECT',
        properties: {
          coursewareId: { type: 'STRING', description: "课件 ID（传 '*' 表示全局默认策略）" },
          coursewareName: { type: 'STRING', description: '课件名称（便于识别）' },
          scorePolicy: { type: 'STRING', description: 'LATEST | MAX | AVERAGE | FIRST' },
          scoreFields: { type: 'STRING', description: '分数所在字段路径，逗号分隔，如 score,data.points' },
          rawFullScore: { type: 'NUMBER', description: '课件原始满分' },
          targetFullScore: { type: 'NUMBER', description: '归集后的目标满分' },
          weightPercentage: { type: 'NUMBER', description: '该课件在总评中的权重（百分比）' },
          lessonId: { type: 'STRING', description: '关联课时 ID（可选）' },
          autoRecordEnabled: {
            type: 'BOOLEAN',
            description: '是否开启「自动录入成绩」：提交后由服务端按规则直接写入学期成绩，免去教师逐条点击',
          },
          autoRecordMinCompletion: {
            type: 'NUMBER',
            description:
              '自动录入的完成度门槛（0~1）。完成度低于该值的提交不自动录入，留给教师人工判定。0 表示不设门槛',
          },
        },
        required: ['coursewareId'],
      },
      // 运行时由 packages/core/registry/index.ts 的 getAgentTools() 消费。
      // 此处无需 cast：H-3b 修复后 `@openlearn/plugin-sdk` 已通过 workspace:* 链接到
      // 本地 packages/plugin-sdk，其 openlearn.d.ts 已含 exposeToAgent 声明。
    });

    await commandBus.registerHandler(saveScoreConfigCmdType, {
      async execute(command) {
        const saved = saveScoreConfig(db as any, (command.payload || {}) as any);
        await eventBus.publish({
          id: uuidv7(),
          type: 'courseware.score_config_saved',
          source: 'builtin.courseware',
          payload: { ...saved },
          timestamp: Date.now(),
          correlationId: command.id,
        });
        return { success: true, ...saved };
      },
    });

    const listScoreConfigsCmdType = 'courseware.list_score_configs';
    await actionRegistry.register({
      id: 'core-courseware-list-score-configs',
      commandType: listScoreConfigsCmdType,
      description: '列出所有已配置的课件成绩归集策略',
      capabilityRequired: 'lesson:read',
      inputSchema: { type: 'OBJECT', properties: {} },
    });

    await commandBus.registerHandler(listScoreConfigsCmdType, {
      async execute() {
        return { success: true, configs: listScoreConfigs(db as any) };
      },
    });

    // --- COURSEWARE REGRADE HANDLER（按当前策略重算既有成绩） ---
    const regradeCmdType = 'courseware.regrade_attempts';
    await actionRegistry.register({
      id: 'core-courseware-regrade-attempts',
      commandType: regradeCmdType,
      description: '按当前成绩归集策略重算既有 attempt 的官方成绩（改配置后回填）',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          attemptId: { type: 'STRING', description: '单个 attempt ID（与 coursewareId 二选一）' },
          coursewareId: { type: 'STRING', description: '按课件批量重算（最多 2000 个 attempt）' },
          limit: { type: 'NUMBER', description: '批量重算上限，默认 500' },
        },
      },
    });

    await commandBus.registerHandler(regradeCmdType, {
      async execute(command) {
        const payload = (command.payload || {}) as any;
        const attemptId = typeof payload.attemptId === 'string' ? payload.attemptId.trim() : '';
        const coursewareId = typeof payload.coursewareId === 'string' ? payload.coursewareId.trim() : '';
        if (!attemptId && !coursewareId) {
          throw new Error('courseware.regrade_attempts: attemptId or coursewareId is required');
        }

        const requestedLimit = Number(payload.limit);
        const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 2000) : 500;

        let attemptIds: string[];
        if (attemptId) {
          attemptIds = [attemptId];
        } else {
          const rows = db
            .prepare('SELECT id FROM courseware_attempt WHERE courseware_id = ? ORDER BY started_at DESC LIMIT ?')
            .all(coursewareId, limit) as any[];
          attemptIds = (rows || []).map((r) => String(r.id));
        }

        const regraded: any[] = [];
        let failed = 0;
        for (const id of attemptIds) {
          try {
            const agg = aggregateAttemptScore(db as any, id, { coursewareId: coursewareId || null });
            if (agg.finalScore === null) continue;
            const current = db.prepare('SELECT * FROM submission_result WHERE attempt_id = ?').get(id) as any;
            if (!current) continue;
            let mergedExtra: any = {};
            try {
              mergedExtra = JSON.parse(current.extra_json || '{}');
            } catch (e) {}
            mergedExtra = { ...mergedExtra, score_aggregation: describeAggregation(agg) };
            db.prepare('UPDATE submission_result SET score = ?, extra_json = ? WHERE attempt_id = ?').run(
              agg.finalScore,
              JSON.stringify(mergedExtra),
              id,
            );
            regraded.push({ attemptId: id, score: agg.finalScore, samples: agg.samples.length, policy: agg.policy });
          } catch (e) {
            failed += 1;
          }
        }

        return { success: true, scanned: attemptIds.length, regraded: regraded.length, failed, results: regraded };
      },
    });

    // --- COURSEWARE GET RAW DATA HANDLER ---
    const getAttemptRawDataCmdType = 'courseware.get_attempt_raw_data';
    await actionRegistry.register({
      id: 'core-courseware-get-attempt-raw-data',
      commandType: getAttemptRawDataCmdType,
      description: 'Get all captured raw events/submits for a student attempt',
      capabilityRequired: 'lesson:read',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          attemptId: { type: 'STRING', description: 'ID of the attempt to query' },
        },
        required: ['attemptId'],
      },
    });

    await commandBus.registerHandler(getAttemptRawDataCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const { attemptId } = payload;
        // Surface 事件优先、submission_raw 回退；行形状保持旧契约。
        return readAttemptRawEvents(db, attemptId);
      },
    });

    // --- COURSEWARE GET ANSWER DETAILS HANDLER（IL07DM · P1）---
    // 逐题作答明细的结构化读取（教师复盘 / AI 诊断）。
    // 能力沿用 `lesson:read`（与上一行的 raw 读取同一口径，不新增能力串）。
    const getAnswerDetailsCmdType = 'courseware.get_attempt_answer_details';
    await actionRegistry.register({
      id: 'core-courseware-get-attempt-answer-details',
      commandType: getAnswerDetailsCmdType,
      description:
        'Get per-question answer details for a courseware attempt ' +
        '(question id, response, correctness when the courseware declares it, elapsed time)',
      capabilityRequired: 'lesson:read',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          attemptId: { type: 'STRING', description: 'ID of the attempt to query' },
        },
        required: ['attemptId'],
      },
    });

    await commandBus.registerHandler(getAnswerDetailsCmdType, {
      async execute(command) {
        const payload = command.payload as { attemptId: string };
        const { attemptId } = payload;
        const summary = readAnswerDetails(db, attemptId);
        return applyPluginGrades(summary, command.actorId);
      },
    });

    /**
     * 插件侧判分合并（IL07DM · P2）。
     *
     * 探针只采集「学生选了什么」；对错往往需要课件自己的答案键或判分逻辑，
     * 那属于插件领域。插件在探针规格里声明 `probe.graderCommand` 后，宿主在这里
     * 按 `collector` 回查探针、调用 `<owner>.<graderCommand>` 把判定合并进结果。
     *
     * 三条不变量：
     *   1. 失败隔离：单个插件报错/超时不影响读取，保持原判断（多半是 null）；
     *   2. 只读不写：判分不落库，读时重算（插件升级后重新读即纠正）；
     *   3. 不猜：插件没给 `isCorrect` 就保持 null，绝不兜底成 false。
     */
    async function applyPluginGrades(
      summary: ReturnType<typeof readAnswerDetails>,
      actorId: string,
    ): Promise<ReturnType<typeof readAnswerDetails> & { gradedBy?: Record<string, string> }> {
      const collectors = new Set(
        summary.questions
          .map((question) => question.source)
          .filter((source): source is string => typeof source === 'string' && source.startsWith('probe:')),
      );
      if (collectors.size === 0) return summary;

      // 解析失败与「没有注册表」等价：都当作无法判分，直接返回原摘要。
      // 不写初始值：catch 分支必然 return，初值永远不会被读取（ESLint no-useless-assignment）。
      let registry: {
        get?: (owner: string, id: string) => { probe?: { graderCommand?: string } } | null;
      } | null;
      try {
        registry = await ctx.resolve(ICoursewareRuntimeScriptRegistryToken);
      } catch {
        return summary;
      }
      if (!registry || typeof registry.get !== 'function') return summary;

      // 平台自身发布的探针不需要（也不应该）由插件判分。
      const graderOwners = new Map<string, { owner: string; graderCommand: string; collector: string }>();
      for (const collector of collectors) {
        const parsed = splitCollector(collector.slice('probe:'.length));
        if (!parsed) continue;
        const script = registry.get(parsed.owner, parsed.id);
        const graderCommand = script?.probe?.graderCommand;
        if (typeof graderCommand !== 'string' || !graderCommand.trim()) continue;
        // 判分按 owner 聚合：一个插件一次调用处理它采集的全部题目。
        graderOwners.set(`${collector.slice('probe:'.length)}`, {
          owner: parsed.owner,
          graderCommand: graderCommand.trim(),
          collector: collector.slice('probe:'.length),
        });
      }
      if (graderOwners.size === 0) return summary;

      const byOwner = new Map<string, { graderCommand: string; qids: Set<string> }>();
      for (const entry of graderOwners.values()) {
        const existing = byOwner.get(entry.owner);
        if (existing) {
          for (const qid of summary.questions
            .filter((q) => q.source === `probe:${entry.collector}`)
            .map((q) => q.qid)) {
            existing.qids.add(qid);
          }
        } else {
          byOwner.set(entry.owner, {
            graderCommand: entry.graderCommand,
            qids: new Set(summary.questions.filter((q) => q.source === `probe:${entry.collector}`).map((q) => q.qid)),
          });
        }
      }

      let merged = summary as ReturnType<typeof readAnswerDetails> & { gradedBy?: Record<string, string> };
      for (const [owner, { graderCommand, qids }] of byOwner) {
        const items = summary.questions
          .filter((question) => qids.has(question.qid))
          .map((question) => ({
            qid: question.qid,
            kind: question.kind,
            stem: question.stem,
            response: question.response,
            itemId: question.itemId,
            elapsedMs: question.elapsedMs,
          }));
        if (items.length === 0) continue;
        try {
          const commandType = resolvePluginCommandType(graderCommand, owner);
          const gradeCommand = await commandBus.createCommand(
            commandType,
            { attemptId: summary.attemptId, items },
            actorId,
          );
          const result = await commandBus.execute(gradeCommand);
          const grades = normalizeGradePayload(result);
          if (grades.length > 0) merged = applyQuestionGrades(merged, grades, owner);
        } catch (err) {
          // 插件判分是「增强」而不是「前置条件」：失败就保持原判断。
          console.warn(
            `[courseware.get_attempt_answer_details] plugin grader "${owner}.${graderCommand}" failed (ignored):`,
            (err as Error)?.message ?? err,
          );
        }
      }
      return merged;
    }

    // --- COURSEWARE LIST HANDLER ---
    const listCoursewareCmdType = 'courseware.list';
    await actionRegistry.register({
      id: 'core-courseware-list',
      commandType: listCoursewareCmdType,
      description: 'List uploaded interactive coursewares（可选按名称/id/uuid 搜索、策略筛选与分页）',
      capabilityRequired: 'lesson:read',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          includeTotal: {
            type: 'BOOLEAN',
            description: '返回 total/limit/offset/hasMore 元数据；默认 false，保持裸数组响应',
          },
          includeUsage: {
            type: 'BOOLEAN',
            description: '为每行附加课节引用、历史班级、作答统计与 cleanable 标记（管理页治理用）',
          },
          query: {
            type: 'STRING',
            description: '按 name / id / uuid 模糊搜索（最多 100 字符）；传入即返回分页元数据',
          },
          policyFilter: {
            type: 'STRING',
            description: '策略筛选：all | autoSubmitOn | networkHttps | nonDefault',
          },
          limit: {
            type: 'NUMBER',
            description: `单页条数，默认 ${COURSEWARE_LIST_LIMIT}，上限 ${COURSEWARE_LIST_LIMIT}`,
          },
          offset: {
            type: 'NUMBER',
            description: '分页偏移，默认 0',
          },
        },
      },
    });

    await commandBus.registerHandler(listCoursewareCmdType, {
      async execute(command) {
        return listCoursewareRows(db, command.payload);
      },
    });

    // --- COURSEWARE DUPLICATE GROUPS (P3-b, 只读建议) ---
    const listCoursewareDuplicatesCmdType = 'courseware.list_duplicates';
    await actionRegistry.register({
      id: 'core-courseware-list-duplicates',
      commandType: listCoursewareDuplicatesCmdType,
      description: '列出疑似重复课件分组（优先内容哈希，其次文件名+大小；只做建议，不自动合并）',
      capabilityRequired: 'lesson:read',
      inputSchema: { type: 'OBJECT', properties: {} },
    });

    await commandBus.registerHandler(listCoursewareDuplicatesCmdType, {
      async execute() {
        return collectCoursewareDuplicateGroups(db);
      },
    });

    // --- COURSEWARE BATCH POLICY UPDATE (P3-c, 全有或全无) ---
    const batchPolicyCmdType = 'courseware.batch_update_policy';
    await actionRegistry.register({
      id: 'core-courseware-batch-update-policy',
      commandType: batchPolicyCmdType,
      description: `批量修改课件策略（动作：${COURSEWARE_POLICY_BATCH_ACTIONS.join(' / ')}）。放开 https 必须带 confirmEscalation=true；任一课件不存在则整批不写。`,
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          ids: {
            type: 'ARRAY',
            description: '课件 id 列表（1–200，重复自动去重）',
            items: { type: 'STRING' },
          },
          action: {
            type: 'STRING',
            description: `操作动作：${COURSEWARE_POLICY_BATCH_ACTIONS.join(' / ')}`,
          },
          confirmEscalation: {
            type: 'BOOLEAN',
            description: 'action=network-https 时必须为 true（课件 CSP 将放行外网 https）',
          },
        },
        required: ['ids', 'action'],
      },
    });

    await commandBus.registerHandler(batchPolicyCmdType, {
      async execute(command) {
        const payload = command.payload as { ids?: unknown; action?: unknown; confirmEscalation?: unknown };
        const result = applyCoursewarePolicyBatch(db, payload);
        // 一批只发一条事件；没有任何行发生变化时不留噪点。
        if (result.updatedIds.length > 0) {
          await eventBus.publish({
            id: uuidv7(),
            type: 'courseware.policy_batch_updated',
            source: 'builtin.courseware',
            payload: {
              action: payload.action,
              actorId: command.actorId,
              ids: result.ids,
              updatedIds: result.updatedIds,
              unchangedIds: result.unchangedIds,
              changes: result.changes.filter((change) => result.updatedIds.includes(change.id)),
            },
            timestamp: Date.now(),
            correlationId: command.id,
          });
        }
        return { success: true, ...result };
      },
    });

    // --- COURSEWARE DELETE HANDLER ---
    const deleteCoursewareCmdType = 'courseware.delete';
    await actionRegistry.register({
      id: 'core-courseware-delete',
      commandType: deleteCoursewareCmdType,
      description: 'Delete a courseware and remove all its local files',
      capabilityRequired: 'lesson:write',
      inputSchema: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING', description: 'ID of the courseware to delete' },
        },
        required: ['id'],
      },
    });

    await commandBus.registerHandler(deleteCoursewareCmdType, {
      async execute(command) {
        const payload = command.payload as any;
        const { id } = payload;
        const courseware = db.prepare('SELECT uuid FROM courseware WHERE id = ?').get(id) as
          { uuid: string } | undefined;
        if (courseware) {
          // IL0AY5 P2：有课节引用或真实作答的课件禁止物理删除，避免课节断链与成绩证据丢失。
          const usage = resolveCoursewareUsage(collectCoursewareUsage(db), courseware.uuid);
          if (!usage.cleanable) {
            const error = new Error(
              `课件仍被 ${usage.lessonCount} 个课节引用，或存在 ${usage.attemptCount} 次真实作答，不能物理删除；请先解除引用或改为停用。`,
            ) as Error & { status: number; code: string; usage?: unknown };
            error.status = 409;
            error.code = 'COURSEWARE_IN_USE';
            error.usage = usage;
            throw error;
          }
          db.prepare('DELETE FROM courseware WHERE id = ?').run(id);
          const storageDir = path.resolve(resolveDataDir(), 'storage', 'courseware', courseware.uuid);
          if (fs.existsSync(storageDir)) {
            fs.rmSync(storageDir, { recursive: true, force: true });
          }
          await eventBus.publish({
            id: uuidv7(),
            type: 'courseware.deleted',
            source: 'builtin.courseware',
            payload: { id },
            timestamp: Date.now(),
            correlationId: command.id,
          });
        }
        return { success: true };
      },
    });
  },
  deactivate: async () => {
    // 回收平台原生运行时脚本（内置插件为 critical，实际不会被停用；此处仅作声明式清理）
    // 分数监视器与逐题探针同属 '@openlearn/plugin-builtin'，一次 clear 即可覆盖两者。
    try {
      if (nativeRuntimeScriptRegistry && typeof nativeRuntimeScriptRegistry.clear === 'function') {
        nativeRuntimeScriptRegistry.clear(SCORE_MONITOR_SCRIPT_OWNER);
        nativeRuntimeScriptRegistry = null;
      }
    } catch (err) {
      console.warn('[builtin] 回收原生课件运行时脚本失败（已忽略）:', (err as Error).message);
    }
    // Cleanups automatically handled by ResourceTracker
  },
};
