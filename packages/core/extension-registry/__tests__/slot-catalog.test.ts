import { describe, it, expect } from 'vitest';
import { buildSlotCatalog } from '../slot-catalog.js';
import { ALL_EXTENSION_POINTS } from '../extension-points.js';
import { SLOT_TOTAL } from '../slot-contracts.generated.js';
import { DECLARATIVE_CONTRIBUTES_KEYS } from '../../esm-loader/manifest-schema.js';

describe('槽位目录（Issue IKZWW7 · P0-3）', () => {
  const catalog = buildSlotCatalog();

  it('槽位条目数与 ExtensionSlot 联合类型一致，声明式键单独列出', () => {
    expect(catalog.total).toBe(SLOT_TOTAL);
    expect(catalog.slots).toHaveLength(SLOT_TOTAL);
    // manifest 白名单 = 槽位键 + 声明式键（`locales` 不进白名单，故单列排除）
    const declarativeInWhitelist = catalog.declarativeKeys.filter((key) => key !== 'locales');
    expect(catalog.slots.length + declarativeInWhitelist.length).toBe(Object.keys(ALL_EXTENSION_POINTS).length);
    expect(catalog.declarativeKeys).toContain('palette.items');
  });

  it('id 唯一、domain 非空、按 id 排序', () => {
    const ids = catalog.slots.map((slot) => slot.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(catalog.slots.every((slot) => slot.domain.length > 0 && !slot.id.startsWith('.'))).toBe(true);
    expect(ids).toEqual([...ids].sort());
  });

  it('P0-2 新槽位带 props 契约，字段名与投影一致', () => {
    const toolbar = catalog.slots.find((slot) => slot.id === 'gradebook.toolbar.action');
    expect(toolbar?.props?.propsType).toBe('GradebookToolbarActionSlotProps');
    expect(toolbar?.props?.fields.map((field) => field.name)).toEqual([
      'classId',
      'className',
      'semesterName',
      'weights',
      'refresh',
      'lang',
      'dispatcher',
    ]);

    const column = catalog.slots.find((slot) => slot.id === 'gradebook.column.addon');
    const rowField = column?.props?.fields.find((field) => field.name === 'row');
    expect(rowField?.type).toBe('SemesterGradeRowView');

    const card = catalog.slots.find((slot) => slot.id === 'assignment.card.action');
    expect(card?.props?.fields.some((field) => field.name === 'assignment')).toBe(true);
  });

  it('无 props 契约的槽位返回 null（而非空对象），有契约的必有字段数组', () => {
    for (const slot of catalog.slots) {
      if (slot.props === null) continue;
      expect(slot.props.propsType.length).toBeGreaterThan(0);
      expect(Array.isArray(slot.props.fields)).toBe(true);
    }
    expect(catalog.withPropsSchema).toBe(catalog.slots.filter((slot) => slot.props !== null).length);
  });

  it('生命周期元数据可透传（弃用槽位带 replacement 或 removedIn）', () => {
    const deprecated = catalog.slots.filter((slot) => slot.deprecated);
    expect(Array.isArray(deprecated)).toBe(true);
    for (const slot of deprecated) {
      expect(Boolean(slot.replacement || slot.removedIn)).toBe(true);
    }
  });

  it('声明式键不会出现在槽位列表里', () => {
    const ids = new Set(catalog.slots.map((slot) => slot.id));
    for (const key of DECLARATIVE_CONTRIBUTES_KEYS) {
      expect(ids.has(key)).toBe(false);
    }
  });
});
