import React, { useEffect, useRef, useState } from 'react';
import { Settings, Undo2, Redo2, X, Trash2, Plus, Paintbrush, Loader2, Save, Check, AlertCircle } from 'lucide-react';
import { AssignmentBindingField } from './AssignmentBindingField';
import { AssignmentPeerProgressPanel } from './AssignmentPeerProgressPanel';
import { LearningSurfaceBindingPanel } from './LearningSurfaceBindingPanel';
import { propertyEditorRegistry } from '../properties/PropertyEditorRegistry';
import { getElementCapability } from '../core/element-capabilities';
import { buildQuizAnswerFields, resolveCorrectIndex } from '../../../../packages/core/whiteboard/quiz-answer.js';
import { paletteItemRegistry } from '../../teacher/lesson-editor/palette-item-registry';
import { ExtensionPointRenderer } from '../../../plugin-host/extension-point-renderer';

/**
 * 属性保存的结果。
 *
 * 为什么不用 `boolean`：这里要区分三种状态 ——
 * - `saved`：真的落库了，可以提示“已保存”；
 * - `failed`：请求抛错，必须提示失败（旧实现在这里只 `console.error`，
 *   界面上完全看不出来，老师会以为存住了）；
 * - `noop`：没有选中元素 / 没有持久化通道，什么都没发生 ——
 *   此时**不能**提示“已保存”，那是在骗人。
 */
export type ElementUpdateResult = 'saved' | 'failed' | 'noop';

export interface WhiteboardPropertiesSidebarProps {
  isEditMode: boolean;
  selectedShapeId: string | null;
  setSelectedShapeId: (id: string | null) => void;
  activePropertiesElementId: string | null;
  setActivePropertiesElementId: (id: string | null) => void;
  safeElements: Array<{ id: string; type: string; data: string; [key: string]: any }>;
  editingProperties: any;
  handleLocalPropChange: (key: string, val: any) => void;
  handlePropBlur: (key: string, val: any) => void;
  handleNumericPropBlur: (key: string, val: any) => void;
  handlePropsUpdate: (propsToUpdate: any) => void;
  handleUpdateElementData: (props: any) => void | ElementUpdateResult | Promise<void | ElementUpdateResult>;
  handleElementDelete: (id: string) => void;
  handleUndoProp: () => void;
  handleRedoProp: () => void;
  propertyUndoStack: Record<string, any[]>;
  propertyRedoStack: Record<string, any[]>;
  isSyncing: boolean;
  lessonId: string;
  classId?: string | null;
  fullscreenBroadcastClassId?: string | null;
  handleAddOption: () => void;
  handleRemoveOption: (idx: number) => void;
  handleOptionChangeLocal: (idx: number, val: string) => void;
  handleOptionBlur: (idx: number, val: string) => void;
  /** 主题声明的属性检查器位置：右侧栏或画布下方横栏 */
  layout?: 'side' | 'bottom';
}

export const WhiteboardPropertiesSidebar: React.FC<WhiteboardPropertiesSidebarProps> = ({
  isEditMode,
  selectedShapeId,
  setSelectedShapeId,
  activePropertiesElementId,
  setActivePropertiesElementId,
  safeElements,
  editingProperties,
  handleLocalPropChange,
  handlePropBlur,
  handleNumericPropBlur,
  handlePropsUpdate,
  handleUpdateElementData,
  handleElementDelete,
  handleUndoProp,
  handleRedoProp,
  propertyUndoStack,
  propertyRedoStack,
  isSyncing,
  lessonId,
  classId,
  fullscreenBroadcastClassId,
  handleAddOption,
  handleRemoveOption,
  handleOptionChangeLocal,
  handleOptionBlur,
  layout = 'side',
}) => {
  // 保存反馈（必须在下方 early-return 之前声明：React 要求 hooks 无条件执行）
  const [saveFeedback, setSaveFeedback] = useState<'saved' | 'failed' | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    },
    [],
  );

  if (!isEditMode || !selectedShapeId || !editingProperties) {
    return null;
  }

  const selectedEl = safeElements.find((e) => e.id === selectedShapeId);
  if (!selectedEl) return null;

  /**
   * 点「保存」：等真实结果再给反馈。
   *
   * `noop`（无选中元素 / 无持久化通道）时**不提示** —— 什么都不该说，
   * 否则「已保存」就是假提示。
   */
  const handleSaveClick = async () => {
    const result = await handleUpdateElementData(editingProperties);
    const kind = result === 'saved' || result === 'failed' ? result : null;
    if (!kind) return;

    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    setSaveFeedback(kind);
    // 失败留久一点，给老师时间看清
    feedbackTimer.current = setTimeout(() => setSaveFeedback(null), kind === 'failed' ? 5000 : 2500);
  };

  // 组件类元素（quiz / assignment / 课件 / 插件组件等）的宽高、尺寸输入形态
  // 统一由能力表决定（见 core/element-capabilities.ts），这里不再维护类型清单。
  const capability = getElementCapability(selectedEl.type);
  const isWidget = capability.sidebarCard || paletteItemRegistry.has(selectedEl.type);
  if (isWidget && activePropertiesElementId !== selectedShapeId) {
    return null;
  }

  // Issue #107：随堂测验的正确答案以选项索引 `correctIndex` 为权威字段。
  // 旧数据只有 `correctAnswer`（历史下拉写的是选项文本）时在这里读时换算，不需要数据迁移；
  // 保存时两个字段一起写（见下方下拉的 onChange），兼容仍在读旧字段的代码。
  const quizOptions: string[] = Array.isArray(editingProperties.options)
    ? editingProperties.options.map((o: any) => String(o))
    : [];
  const quizCorrectIndex = resolveCorrectIndex(editingProperties);
  const optionLabelOf = (idx: number): string => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[idx] || String(idx + 1);

  return (
    <div
      className={
        layout === 'bottom'
          ? 'w-full h-64 max-h-[45%] bg-surface border-t border-theme flex flex-col font-sans text-xs select-none shadow-xl shrink-0 z-20 animate-in slide-in-from-bottom duration-200 text-main'
          : 'w-80 h-full max-h-full bg-surface border-l border-theme flex flex-col font-sans text-xs select-none shadow-xl shrink-0 z-20 animate-in slide-in-from-right duration-200 text-main'
      }
      data-wb-property-panel={layout}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* 顶栏 */}
      <div className="px-4 py-3 border-b border-theme bg-surface-secondary flex justify-between items-center shrink-0">
        <div className="flex items-center gap-2">
          <Settings size={15} className="text-muted animate-spin" style={{ animationDuration: '6s' }} />
          <span className="font-bold text-main text-sm">属性编辑器</span>
        </div>
        <div className="flex items-center gap-1.5 font-sans">
          {/* 撤销 (Undo) 按钮 */}
          <button
            onClick={handleUndoProp}
            disabled={(propertyUndoStack[selectedShapeId] || []).length === 0}
            className={`p-1 rounded-lg transition-all flex items-center justify-center gap-1 border border-transparent select-none cursor-pointer ${
              (propertyUndoStack[selectedShapeId] || []).length === 0
                ? 'text-subtle bg-transparent border-transparent opacity-40 cursor-not-allowed'
                : 'text-main bg-surface hover:bg-surface-secondary hover:border-theme active:bg-surface-secondary'
            }`}
            title="撤销属性修改"
          >
            <Undo2 size={13} />
            {(propertyUndoStack[selectedShapeId] || []).length > 0 && (
              <span className="text-xs font-bold text-muted">{(propertyUndoStack[selectedShapeId] || []).length}</span>
            )}
          </button>

          {/* 重做 (Redo) 按钮 */}
          <button
            onClick={handleRedoProp}
            disabled={(propertyRedoStack[selectedShapeId] || []).length === 0}
            className={`p-1 rounded-lg transition-all flex items-center justify-center gap-1 border border-transparent select-none cursor-pointer ${
              (propertyRedoStack[selectedShapeId] || []).length === 0
                ? 'text-subtle bg-transparent border-transparent opacity-40 cursor-not-allowed'
                : 'text-main bg-surface hover:bg-surface-secondary hover:border-theme active:bg-surface-secondary'
            }`}
            title="重做属性修改"
          >
            <Redo2 size={13} />
            {(propertyRedoStack[selectedShapeId] || []).length > 0 && (
              <span className="text-xs font-bold text-muted">{(propertyRedoStack[selectedShapeId] || []).length}</span>
            )}
          </button>

          <div className="h-4 w-px bg-border-theme mx-0.5 shrink-0" />

          <button
            onClick={() => {
              setActivePropertiesElementId(null);
              setSelectedShapeId(null);
            }}
            className="text-muted hover:text-main hover:bg-surface-secondary p-1 rounded-full transition-all cursor-pointer"
            title="关闭属性编辑器"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* 内容区 */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* 基本标签和信息 */}
        <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-muted text-xs font-bold uppercase tracking-wider">组件类型</span>
            <span className="px-2 py-0.5 bg-primary-theme-light text-primary-theme rounded text-xs font-bold uppercase tracking-wider">
              {selectedEl.type}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted text-xs font-bold uppercase tracking-wider">组件标识</span>
            <span className="font-mono text-muted text-xs truncate max-w-[155px]" title={selectedEl.id}>
              {selectedEl.id}
            </span>
          </div>
        </div>

        {/* 通用属性: 尺寸（位置仅通过画布拖动调整，不再提供 X/Y 坐标输入 —— Issue #97）
            尺寸输入形态由 core/element-capabilities.ts 的 sizeInput 决定：
            组件卡片由画布拖拽 / 自动平铺控制宽高，图形按宽高或半径编辑。 */}
        {!isWidget && capability.sizeInput !== 'none' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5 flex items-center gap-1.5">尺寸</h4>

            {capability.sizeInput === 'width-height' && (
              <div className="grid grid-cols-2 gap-2 mt-2">
                <div>
                  <label className="block text-xs text-muted font-semibold mb-1">宽度 (Width)</label>
                  <input
                    type="number"
                    min="50"
                    value={Math.round(editingProperties.width ?? 300)}
                    onChange={(e) => handleLocalPropChange('width', parseFloat(e.target.value) || 50)}
                    onBlur={(e) => handleNumericPropBlur('width', e.target.value)}
                    className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
                  />
                </div>
                <div>
                  <label className="block text-xs text-muted font-semibold mb-1">高度 (Height)</label>
                  <input
                    type="number"
                    min="50"
                    value={Math.round(editingProperties.height ?? 300)}
                    onChange={(e) => handleLocalPropChange('height', parseFloat(e.target.value) || 50)}
                    onBlur={(e) => handleNumericPropBlur('height', e.target.value)}
                    className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
                  />
                </div>
              </div>
            )}

            {capability.sizeInput === 'radius' && (
              <div className="mt-2">
                <label className="block text-xs text-muted font-semibold mb-1">半径 (Radius)</label>
                <input
                  type="number"
                  min="5"
                  value={Math.round(editingProperties.radius ?? 50)}
                  onChange={(e) => handleLocalPropChange('radius', parseFloat(e.target.value) || 5)}
                  onBlur={(e) => handleNumericPropBlur('radius', e.target.value)}
                  className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
                />
              </div>
            )}
          </div>
        )}

        {/* 插件注册的属性编辑器 —— 优先于硬编码编辑器 */}
        {(() => {
          const PluginEditor = propertyEditorRegistry.get(selectedEl.type);
          if (PluginEditor) {
            return (
              <PluginEditor
                elementId={selectedEl.id}
                elementType={selectedEl.type}
                data={editingProperties}
                updateData={handlePropsUpdate}
                lessonId={lessonId}
                onClose={() => setSelectedShapeId(null)}
              />
            );
          }

          // 如果未注册专用属性编辑器，但存在 PaletteItemConfig，按其 editFields 自动渲染通用表单
          const pluginPaletteConfig = paletteItemRegistry.get(selectedEl.type);
          if (pluginPaletteConfig) {
            const fields = pluginPaletteConfig.editFields || [];
            return (
              <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
                <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5 flex items-center justify-between">
                  <span>{pluginPaletteConfig.labelZh} 配置</span>
                  <span className="text-xs text-muted font-normal">插件扩展</span>
                </h4>
                {fields.length === 0 ? (
                  <div>
                    <label className="block text-xs text-muted font-semibold mb-1">标题 (Title)</label>
                    <input
                      type="text"
                      value={editingProperties.title || ''}
                      onChange={(e) => handleLocalPropChange('title', e.target.value)}
                      onBlur={(e) => handlePropBlur('title', e.target.value)}
                      className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
                      placeholder="组件标题..."
                    />
                  </div>
                ) : (
                  fields.map((field) => {
                    const val = editingProperties[field.key] ?? '';
                    if (field.kind === 'textarea') {
                      return (
                        <div key={field.key}>
                          <label className="block text-xs text-muted font-semibold mb-1">{field.labelZh}</label>
                          <textarea
                            value={val}
                            onChange={(e) => handleLocalPropChange(field.key, e.target.value)}
                            onBlur={(e) => handlePropBlur(field.key, e.target.value)}
                            className="w-full h-20 p-2 border border-theme rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main resize-none font-medium leading-relaxed"
                            placeholder={field.placeholderZh || ''}
                          />
                        </div>
                      );
                    }
                    if (field.kind === 'select') {
                      return (
                        <div key={field.key}>
                          <label className="block text-xs text-muted font-semibold mb-1">{field.labelZh}</label>
                          <select
                            value={val}
                            onChange={(e) => {
                              handleLocalPropChange(field.key, e.target.value);
                              handlePropBlur(field.key, e.target.value);
                            }}
                            className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs bg-surface text-main focus:outline-none focus:ring-1 focus:ring-primary-theme"
                          >
                            <option value="">请选择...</option>
                            {(field.options || []).map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      );
                    }
                    return (
                      <div key={field.key}>
                        <label className="block text-xs text-muted font-semibold mb-1">{field.labelZh}</label>
                        <input
                          type="text"
                          value={val}
                          onChange={(e) => handleLocalPropChange(field.key, e.target.value)}
                          onBlur={(e) => handlePropBlur(field.key, e.target.value)}
                          className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
                          placeholder={field.placeholderZh || ''}
                        />
                      </div>
                    );
                  })
                )}
              </div>
            );
          }

          return null;
        })()}

        {/* 1. QUIZ (测验配置) */}
        {selectedEl.type === 'quiz' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">随堂测验配置</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">测验题目 (Question)</label>
              <textarea
                value={editingProperties.question || ''}
                onChange={(e) => handleLocalPropChange('question', e.target.value)}
                onBlur={(e) => handlePropBlur('question', e.target.value)}
                className="w-full h-20 p-2 border border-theme rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main resize-none font-medium leading-relaxed"
                placeholder="编写问题描述..."
              />
            </div>

            {/* Correct answer selector（Issue #107：以选项索引 correctIndex 为权威，同时同步旧字段 correctAnswer） */}
            {(editingProperties.options || []).length > 0 && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5">
                <label className="block text-xs text-amber-500 font-bold mb-1.5">⚠️ 正确答案 (Correct Answer)</label>
                <select
                  value={quizCorrectIndex === null ? '' : String(quizCorrectIndex)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const index = raw === '' ? null : Number(raw);
                    // 一次写入两个字段：correctIndex 是权威，correctAnswer（选项文本）供仍在读旧字段的代码使用
                    handlePropsUpdate(buildQuizAnswerFields(index, quizOptions));
                  }}
                  className={`w-full px-2 py-1.5 border rounded-lg text-xs font-medium focus:outline-none focus:ring-1 focus:ring-amber-500 cursor-pointer ${
                    quizCorrectIndex !== null
                      ? 'border-green-500/40 bg-green-500/10 text-green-600'
                      : 'border-amber-500/40 bg-surface text-main'
                  }`}
                >
                  <option value="">-- 请选择正确答案 --</option>
                  {quizOptions.map((opt: string, idx: number) => (
                    <option key={idx} value={String(idx)}>
                      {optionLabelOf(idx)}. {opt}
                    </option>
                  ))}
                </select>
                {quizCorrectIndex === null && (
                  <p className="text-xs text-amber-500 mt-1">未设置正确答案将无法自动判分</p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs text-muted font-semibold">选项列表 (Options)</label>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {(editingProperties.options || []).map((opt: string, idx: number) => {
                  const optionLabels = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
                  const label = optionLabels[idx] || idx + 1;
                  return (
                    <div key={idx} className="flex items-center gap-1.5">
                      <span className="font-bold text-main bg-surface-secondary rounded px-1.5 py-1 text-center shrink-0 min-w-[22px]">
                        {label}
                      </span>
                      <input
                        type="text"
                        value={opt || ''}
                        onChange={(e) => handleOptionChangeLocal(idx, e.target.value)}
                        onBlur={(e) => handleOptionBlur(idx, e.target.value)}
                        className="flex-1 px-2 py-1 border border-theme rounded-lg text-xs font-medium bg-surface text-main"
                      />
                      <button
                        onClick={() => handleRemoveOption(idx)}
                        title="删除选项"
                        className="text-muted hover:text-rose-500 hover:bg-rose-500/10 p-1 rounded-md shrink-0 transition-colors cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>

              <button
                onClick={handleAddOption}
                className="w-full mt-2 py-1 bg-surface-secondary hover:bg-surface-secondary text-main font-bold border border-theme rounded-lg flex items-center justify-center gap-1 transition-all text-xs cursor-pointer"
              >
                <Plus size={12} /> 添加选项
              </button>
            </div>
          </div>
        )}

        {/* 2. ASSIGNMENT (作业配置) */}
        {selectedEl.type === 'assignment' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">作业选项配置</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">作业任务标题 (Title)</label>
              <input
                type="text"
                value={editingProperties.title || ''}
                onChange={(e) => handleLocalPropChange('title', e.target.value)}
                onBlur={(e) => handlePropBlur('title', e.target.value)}
                className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
                placeholder="作业名..."
              />
            </div>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">详细作业要求描述</label>
              <textarea
                value={editingProperties.description || ''}
                onChange={(e) => handleLocalPropChange('description', e.target.value)}
                onBlur={(e) => handlePropBlur('description', e.target.value)}
                className="w-full h-24 p-2 border border-theme rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main resize-none font-medium leading-relaxed"
                placeholder="请输入详细的作业指南..."
              />
            </div>
            <AssignmentBindingField
              lessonId={lessonId}
              classId={classId || fullscreenBroadcastClassId || undefined}
              elementId={selectedEl.id}
              value={editingProperties.assignmentId || ''}
              draftTitle={editingProperties.title || ''}
              draftDescription={editingProperties.description || ''}
              onChange={(assignmentId) => {
                handleLocalPropChange('assignmentId', assignmentId);
                void handlePropBlur('assignmentId', assignmentId);
              }}
            />
            {editingProperties.assignmentId ? (
              <AssignmentPeerProgressPanel
                key={String(editingProperties.assignmentId)}
                assignmentId={String(editingProperties.assignmentId)}
              />
            ) : null}
          </div>
        )}

        {/* 2.5 LEARNING SURFACE (统一内容 / 活动宿主) */}
        {selectedEl.type === 'learning_surface' && (
          <LearningSurfaceBindingPanel
            key={`${selectedEl.id}:${String(editingProperties.surfaceId ?? '')}`}
            lessonId={lessonId}
            elementId={selectedEl.id}
            surfaceId={typeof editingProperties.surfaceId === 'string' ? editingProperties.surfaceId : undefined}
            title={typeof editingProperties.title === 'string' ? editingProperties.title : undefined}
            onBound={(patch) => handleUpdateElementData(patch)}
            onUnbound={() => handleUpdateElementData({ surfaceId: null })}
          />
        )}

        {/* 3. CODE SANDBOX */}
        {selectedEl.type === 'code-sandbox' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">动态运行代码定制</h4>
            <div>
              <label className="block text-xs text-slate-400 font-semibold mb-1">沙箱程序代码 (Source Code)</label>
              <textarea
                value={editingProperties.code || ''}
                onChange={(e) => handleLocalPropChange('code', e.target.value)}
                onBlur={(e) => handlePropBlur('code', e.target.value)}
                className="w-full h-48 p-3 border border-slate-300 rounded-lg text-xs font-mono focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-slate-900 text-slate-100 resize-none leading-relaxed"
                placeholder="// 编写交互沙箱代码..."
              />
            </div>
          </div>
        )}

        {/* 4. MATH GRAPH */}
        {selectedEl.type === 'math-graph' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">函数解析拟合</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">函数表达式 y = f(x)</label>
              <input
                type="text"
                value={editingProperties.equation || ''}
                onChange={(e) => handleLocalPropChange('equation', e.target.value)}
                onBlur={(e) => handlePropBlur('equation', e.target.value)}
                className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
              />
              <p className="text-xs text-muted mt-1 leading-snug">
                支持标准 JS 表达式。 示例：
                <br />• <code className="bg-surface-secondary px-1 rounded">Math.sin(x)</code> 正负弦波形
                <br />• <code className="bg-surface-secondary px-1 rounded">Math.cos(x) * x</code> 振幅衰减
              </p>
            </div>
          </div>
        )}

        {/* 5. PRESENTATION */}
        {selectedEl.type === 'presentation' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">幻灯片 Markdown 文案</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">Markdown 源代码</label>
              <textarea
                value={editingProperties.markdown || ''}
                onChange={(e) => handleLocalPropChange('markdown', e.target.value)}
                onBlur={(e) => handlePropBlur('markdown', e.target.value)}
                className="w-full h-64 p-2.5 border border-theme rounded-lg text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary-theme resize-none font-medium leading-relaxed bg-surface text-main"
                placeholder="修改 Markdown 内容..."
              />
            </div>
          </div>
        )}

        {/* 6. TEXT (文字颜色样式) */}
        {selectedEl.type === 'text' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">文字属性管理</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">文本内容</label>
              <input
                type="text"
                value={editingProperties.text || ''}
                onChange={(e) => handleLocalPropChange('text', e.target.value)}
                onBlur={(e) => handlePropBlur('text', e.target.value)}
                className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs font-medium focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
              />
            </div>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">文字大小 (FontSize)</label>
              <input
                type="number"
                min="10"
                max="100"
                value={editingProperties.fontSize || 16}
                onChange={(e) => handleLocalPropChange('fontSize', parseInt(e.target.value) || 10)}
                onBlur={(e) => handleNumericPropBlur('fontSize', e.target.value)}
                className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
              />
            </div>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">文字填充颜色</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={editingProperties.color || '#000000'}
                  onChange={(e) => handleLocalPropChange('color', e.target.value)}
                  onBlur={(e) => handlePropBlur('color', e.target.value)}
                  className="w-8 h-8 rounded border border-theme cursor-pointer shrink-0 bg-surface"
                />
                <span className="font-mono text-xs text-muted">{editingProperties.color || '#000000'}</span>
              </div>
            </div>
          </div>
        )}

        {/* 7. RECTANGLE 和 SHAPE */}
        {(selectedEl.type === 'rectangle' || selectedEl.type === 'shape') && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">矩形样式配置</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">外边框颜色</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={editingProperties.stroke || '#000000'}
                  onChange={(e) => handleLocalPropChange('stroke', e.target.value)}
                  onBlur={(e) => handlePropBlur('stroke', e.target.value)}
                  className="w-8 h-8 rounded border border-theme cursor-pointer shrink-0 bg-surface"
                />
                <span className="font-mono text-xs text-muted">{editingProperties.stroke || '#000000'}</span>
              </div>
            </div>
          </div>
        )}

        {/* 8. CIRCLE */}
        {selectedEl.type === 'circle' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">圆形样式配置</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">外边框颜色</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={editingProperties.stroke || '#000000'}
                  onChange={(e) => handleLocalPropChange('stroke', e.target.value)}
                  onBlur={(e) => handlePropBlur('stroke', e.target.value)}
                  className="w-8 h-8 rounded border border-theme cursor-pointer shrink-0 bg-surface"
                />
                <span className="font-mono text-xs text-muted">{editingProperties.stroke || '#000000'}</span>
              </div>
            </div>
          </div>
        )}

        {/* 9. PEN */}
        {selectedEl.type === 'pen' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">线条样式配置</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">折线颜色</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={editingProperties.color || '#000000'}
                  onChange={(e) => handleLocalPropChange('color', e.target.value)}
                  onBlur={(e) => handlePropBlur('color', e.target.value)}
                  className="w-8 h-8 rounded border border-theme cursor-pointer shrink-0 bg-surface"
                />
                <span className="font-mono text-xs text-muted">{editingProperties.color || '#000000'}</span>
              </div>
            </div>
          </div>
        )}

        {/* 10. HIGHLIGHTER */}
        {selectedEl.type === 'highlighter' && (
          <div className="bg-surface p-3 rounded-xl border border-theme shadow-sm space-y-3">
            <h4 className="font-bold text-main text-xs border-b border-theme pb-1.5">高亮荧光标记 (Highlighter)</h4>
            <div>
              <label className="block text-xs text-muted font-semibold mb-1">荧光笔颜色</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={editingProperties.color || '#facc15'}
                  onChange={(e) => handleLocalPropChange('color', e.target.value)}
                  onBlur={(e) => handlePropBlur('color', e.target.value)}
                  className="w-8 h-8 rounded border border-theme cursor-pointer shrink-0 bg-surface"
                />
                <span className="font-mono text-xs text-muted">{editingProperties.color || '#facc15'}</span>
              </div>
            </div>
          </div>
        )}

        <div className="empty:hidden space-y-3">
          <ExtensionPointRenderer
            slot="whiteboard.properties.addon"
            slotProps={{
              elementId: selectedEl.id,
              elementType: selectedEl.type,
              data: editingProperties,
              updateData: handlePropsUpdate,
              lessonId,
              isSyncing,
            }}
          />
        </div>

        <div className="text-xs text-muted text-center select-none pt-2 font-medium">
          提示：属性在失焦或修改时自动同步，多端可见。
        </div>
      </div>

      {/* 底部操作按钮 */}
      <div className="p-3 border-t border-slate-200 bg-white flex flex-col gap-2 shrink-0">
        <button
          onClick={handleSaveClick}
          disabled={isSyncing}
          className="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-bold transition-all shadow-sm hover:shadow active:scale-[0.98] cursor-pointer flex items-center justify-center gap-1.5 text-xs"
        >
          {isSyncing ? (
            <>
              <Loader2 size={13} className="animate-spin" />
              正在保存...
            </>
          ) : (
            <>
              <Save size={13} />
              保存
            </>
          )}
        </button>

        {/* 保存结果：就在按钮下方，不依赖全局 toast（侧栏底部本来就窄，
            弹窗提示容易把视线拽到屏幕另一头） */}
        <div role="status" aria-live="polite" className="min-h-[16px] text-center">
          {saveFeedback === 'saved' && (
            <span
              data-testid="save-feedback-success"
              className="inline-flex items-center gap-1 text-xs font-bold text-emerald-600"
            >
              <Check size={12} />
              已保存
            </span>
          )}
          {saveFeedback === 'failed' && (
            <span
              data-testid="save-feedback-error"
              className="inline-flex items-center gap-1 text-xs font-bold text-red-600"
            >
              <AlertCircle size={12} />
              保存失败，请重试
            </span>
          )}
        </div>
        <button
          onClick={() => {
            handleElementDelete(selectedShapeId);
            setSelectedShapeId(null);
          }}
          className="w-full py-2 bg-red-50 hover:bg-red-105 text-red-650 rounded-lg font-semibold transition-all flex items-center justify-center gap-1.5 border border-red-200 cursor-pointer text-xs"
        >
          <Trash2 size={13} />
          删除当前组件
        </button>
      </div>
    </div>
  );
};
