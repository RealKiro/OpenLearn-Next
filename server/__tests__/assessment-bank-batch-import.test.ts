// @vitest-environment node
/**
 * Issue IL011H：题库批量导入（模板 / 解析预览 / 批量写入）。
 *
 * 覆盖验收场景：教师下载模板 → 填 20 道题 → 上传预览 → 确认导入；含 2 行格式错误时
 * 给出行号与原因，其余题目仍可入库。这里用 3 行小样本覆盖同一路径。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import ExcelJS from 'exceljs';
import express from 'express';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { setAuditSinkForTests } from '../../packages/core/observability/audit-log.js';
import type { ServerContext } from '../context.js';
import { registerAssessmentRoutes } from '../routes/assessments.js';
import { BANK_CSV_COLUMNS } from '../services/assessment-service.js';
import { ensureTestSchema } from './helpers/test-schema.js';

interface TestRow {
  row: number;
  type: string;
  stem: string;
  config: Record<string, unknown>;
  answerKey: unknown;
  tags: string[];
  difficulty: number | null;
  visibility: 'private' | 'school';
  visibilityFromFile?: boolean;
  errors: string[];
  warnings: string[];
}

/** 测试里用到的响应字段；缺省字段不会在对应断言里访问。 */
interface TestJson {
  rows: TestRow[];
  total: number;
  validCount: number;
  errorCount: number;
  missingTypes: string[];
  warnings: string[];
  imageDescriptors: Array<{ row: number; col: number; name: string }>;
  items: Array<{
    stem: string;
    type: string;
    config: Record<string, unknown>;
    answerKey: unknown;
    tags: string[];
    difficulty: number | null;
    visibility: string;
  }>;
  created: Array<{ visibility: string; id?: string; stem?: string; config?: Record<string, unknown> }>;
  failed: Array<{ row: number }>;
  code?: string;
  error?: string;
}

const TOKEN = 'tok_bank_batch_teacher';
const OWNER = 'usr_bank_batch_teacher';
const STUDENT_TOKEN = 'tok_bank_batch_student';
let server: Server;
let baseUrl: string;

async function call(method: string, path: string, token: string | null, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { cookie: `edu_os_token=${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const buffer = Buffer.from(await res.arrayBuffer());
  let json: TestJson;
  try {
    json = buffer.toString('utf-8') ? (JSON.parse(buffer.toString('utf-8')) as TestJson) : ({} as TestJson);
  } catch {
    json = {} as TestJson;
  }
  return { status: res.status, buffer, text: buffer.toString('utf-8'), json };
}

function csv(rows: string[][]): string {
  return rows
    .map((row) => row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(','))
    .join('\n');
}

const HEADER = [...BANK_CSV_COLUMNS];
const GOOD_CSV = csv([
  HEADER,
  ['single_choice', '单选：1+1=?', '1|2|3', '', 'A', '', '解析一', '数学|基础', '0.5', 'school'],
  ['fill_blank', '填空：光合作用场所', '', '', '叶绿体|阳光', '', '', '生物', '', ''],
]);

beforeAll(async () => {
  ensureTestSchema();
  const db = kernelContainer.db;
  db.prepare('DELETE FROM question_bank_items WHERE owner_id = ?').run(OWNER);
  const sessions: Array<[string, Record<string, unknown>]> = [
    [TOKEN, { userId: OWNER, username: 'bank_batch_teacher', role: 'teacher' }],
    [STUDENT_TOKEN, { userId: 'stu_bank_batch', studentId: 'stu_bank_batch', role: 'student' }],
  ];
  for (const [token, session] of sessions) {
    db.prepare('DELETE FROM client_sessions WHERE id = ?').run(token);
    db.prepare('INSERT INTO client_sessions (id, session_data, expires_at, updated_at) VALUES (?, ?, ?, ?)').run(
      token,
      JSON.stringify(session),
      Date.now() + 3_600_000,
      Date.now(),
    );
  }
  setAuditSinkForTests(null);

  const app = express();
  // 与生产一致：题库批量导入端点走 30MB 中等上传解析器，业务上限由站点设置决定。
  app.use(express.json({ limit: '30mb' }));
  registerAssessmentRoutes({ app } as unknown as ServerContext);
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  kernelContainer.db.prepare('DELETE FROM question_bank_items WHERE owner_id = ?').run(OWNER);
  setAuditSinkForTests(null);
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe('题库批量导入（Issue IL011H）', () => {
  it('下载 CSV / XLSX 模板：表头齐全，XLSX 附填写说明', async () => {
    const csvRes = await call('GET', '/api/question-bank/batch/template?format=csv', TOKEN);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text.charCodeAt(0)).toBe(0xfeff);
    expect(csvRes.text.replace(/^\uFEFF/, '').trim()).toBe(HEADER.join(','));

    const xlsxRes = await call('GET', '/api/question-bank/batch/template?format=xlsx', TOKEN);
    expect(xlsxRes.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(xlsxRes.buffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['题目', '填写说明']);
    expect(workbook.getWorksheet('题目')?.getRow(1).values).toMatchObject({ 1: 'type', 2: 'stem' });
  });

  it('CSV 预览：友好列映射为 config/answerKey，错误行带行号与原因', async () => {
    const payload = `${GOOD_CSV}\nsingle_choice,,1|2,,0,,,,`;
    const res = await call('POST', '/api/question-bank/batch/parse', TOKEN, { format: 'csv', payload });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ total: 3, validCount: 2, errorCount: 1 });
    expect(res.json.rows[0]).toMatchObject({
      row: 2,
      type: 'single_choice',
      config: { options: ['1', '2', '3'], explanation: '解析一' },
      answerKey: { index: 0 },
      tags: ['数学', '基础'],
      difficulty: 0.5,
      visibility: 'school',
      errors: [],
    });
    expect(res.json.rows[1]).toMatchObject({
      row: 3,
      answerKey: { blanks: [['叶绿体'], ['阳光']] },
    });
    expect(res.json.rows[2]).toMatchObject({ row: 4 });
    expect(res.json.rows[2].errors.join('')).toContain('缺少题干');
    // 预览不写库
    const listed = await call('GET', '/api/question-bank', TOKEN);
    expect(listed.json.items).toHaveLength(0);
  });

  it('解析未安装插件题型时给出 missingTypes 且不写库', async () => {
    const payload = csv([HEADER, ['ext-demo:code', '插件题', '', '', '', '{"code":"x"}', '', '', '', '']]);
    const res = await call('POST', '/api/question-bank/batch/parse', TOKEN, { format: 'csv', payload });
    expect(res.status).toBe(200);
    expect(res.json.missingTypes).toContain('ext-demo:code');
    expect(res.json.rows[0].errors.join('')).toContain('未安装的题型');
  });

  it('同文件题干重复：后一行标出前一行行号', async () => {
    const payload = csv([
      HEADER,
      ['single_choice', '重复题干', '1|2', '', '0', '', '', '', '', ''],
      ['single_choice', '重复题干', '1|2', '', '1', '', '', '', '', ''],
    ]);
    const res = await call('POST', '/api/question-bank/batch/parse', TOKEN, { format: 'csv', payload });
    expect(res.status).toBe(200);
    expect(res.json.rows[1].errors.join('')).toContain('题干与第 2 行重复');
  });

  it('XLSX 上传：用 exceljs 生成的文件可正常解析', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('题目');
    sheet.addRow(HEADER);
    sheet.addRow(['single_choice', 'XLSX 题', '甲|乙', '', 'B', '', '', '表格', '1', 'private']);
    const buffer = await workbook.xlsx.writeBuffer();
    const res = await call('POST', '/api/question-bank/batch/parse', TOKEN, {
      format: 'xlsx',
      payload: Buffer.from(buffer as ArrayBuffer).toString('base64'),
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ total: 1, validCount: 1, errorCount: 0 });
    expect(res.json.rows[0]).toMatchObject({ answerKey: { index: 1 }, visibility: 'private' });
  });

  it('确认导入：跳过错误行后其余题目入库，可被组卷复用', async () => {
    const payload = `${GOOD_CSV}\nsingle_choice,,1|2,,0,,,,`;
    const parsed = await call('POST', '/api/question-bank/batch/parse', TOKEN, { format: 'csv', payload });
    expect(parsed.status).toBe(200);
    const rows = parsed.json.rows;

    const blocked = await call('POST', '/api/question-bank/batch', TOKEN, { items: rows, skipInvalid: false });
    expect(blocked.status).toBe(400);
    expect(blocked.json.code).toBe('BANK_IMPORT_INVALID_ITEMS');
    expect(blocked.json.failed).toMatchObject([{ row: 4 }]);

    const committed = await call('POST', '/api/question-bank/batch', TOKEN, {
      items: rows,
      skipInvalid: true,
      visibility: 'private',
    });
    expect(committed.status).toBe(200);
    expect(committed.json).toMatchObject({ total: 3, skipped: 1 });
    expect(committed.json.created).toHaveLength(2);

    const listed = await call('GET', '/api/question-bank', TOKEN);
    expect(listed.json.items).toHaveLength(2);
    const first = listed.json.items.find((item) => item.stem === '单选：1+1=?');
    expect(first).toMatchObject({
      type: 'single_choice',
      config: { options: ['1', '2', '3'], explanation: '解析一' },
      answerKey: { index: 0 },
      tags: ['数学', '基础'],
      difficulty: 0.5,
      // 文件内 school 优先于整批 private
      visibility: 'school',
    });
  });

  it('文件里显式写的可见范围优先于整批选择', async () => {
    const payload = csv([HEADER, ['single_choice', '私有题', '1|2', '', '0', '', '', '', '', 'private']]);
    const parsed = await call('POST', '/api/question-bank/batch/parse', TOKEN, { format: 'csv', payload });
    expect(parsed.json.rows[0]).toMatchObject({ visibilityFromFile: true, visibility: 'private' });
    const committed = await call('POST', '/api/question-bank/batch', TOKEN, {
      items: parsed.json.rows,
      visibility: 'school',
      skipInvalid: true,
    });
    expect(committed.status).toBe(200);
    expect(committed.json.created[0].visibility).toBe('private');
  });

  it('IL01UJ：Markdown 外链与多图在题干/选项中原样保留', async () => {
    const stem = '看 ![图一](https://example.com/a.png) 和 ![图二](https://example.com/b.png)';
    const payload = csv([
      HEADER,
      ['single_choice', stem, '甲 ![选项图](https://example.com/c.png)|乙', '', 'A', '', '', '', '', ''],
    ]);
    const parsed = await call('POST', '/api/question-bank/batch/parse', TOKEN, { format: 'csv', payload });
    expect(parsed.status).toBe(200);
    const committed = await call('POST', '/api/question-bank/batch', TOKEN, {
      items: parsed.json.rows,
      skipInvalid: true,
    });
    expect(committed.status).toBe(200);
    expect(committed.json.created[0].stem).toBe(stem);
    expect(committed.json.created[0].config?.options).toMatchObject([expect.stringContaining('![选项图]'), '乙']);
  });

  it('IL01UJ：XLSX 嵌入图预览只给描述符，确认导入后成为私有资产并写入 Markdown', async () => {
    // 1×1 PNG（首字节即 PNG magic bytes，供图片上传校验使用）
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
      'base64',
    );
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('题目');
    sheet.addRow(HEADER);
    sheet.addRow(['single_choice', '带图题', '甲|乙', '', 'A', '', '', '', '', '']);
    const imageId = workbook.addImage({ buffer: png, extension: 'png' });
    // 表头在 sheet 第 1 行（anchor row 0）；数据在第 2 行（anchor row 1 = grid 数据下标 1）。
    sheet.addImage(imageId, { tl: { col: 1, row: 1 }, ext: { width: 16, height: 16 } });
    const buffer = await workbook.xlsx.writeBuffer();
    const payload = Buffer.from(buffer as ArrayBuffer).toString('base64');

    const parsed = await call('POST', '/api/question-bank/batch/parse', TOKEN, { format: 'xlsx', payload });
    expect(parsed.status).toBe(200);
    expect(parsed.json.imageDescriptors).toMatchObject([{ row: 2, col: 1 }]);
    expect(
      kernelContainer.db.prepare("SELECT id FROM file_assets WHERE original_name LIKE 'embedded-%'").all(),
    ).toHaveLength(0);

    const committed = await call('POST', '/api/question-bank/batch', TOKEN, {
      items: parsed.json.rows,
      skipInvalid: true,
      format: 'xlsx',
      payload,
    });
    expect(committed.status).toBe(200);
    const created = committed.json.created[0];
    expect(created.stem).toContain('/api/files/');
    const asset = kernelContainer.db
      .prepare(
        "SELECT id, access_scope, author_id FROM file_assets WHERE original_name LIKE 'embedded-%' ORDER BY created_at DESC LIMIT 1",
      )
      .get() as { id: string; access_scope: string; author_id: string } | undefined;
    expect(asset).toMatchObject({ access_scope: 'question', author_id: OWNER });
    expect(created.stem).toContain(asset!.id);
    const link = kernelContainer.db
      .prepare('SELECT bank_item_id FROM question_asset_links WHERE asset_id = ?')
      .get(asset!.id) as { bank_item_id: string } | undefined;
    expect(link?.bank_item_id).toBe(created.id);
  });

  it('IL01UJ：导入文件上限从站点设置读取（可配，默认 10MB）', async () => {
    const db = kernelContainer.db;
    db.prepare(
      "INSERT INTO site_settings (id, question_import_max_file_mb) VALUES ('global', 1) ON CONFLICT(id) DO UPDATE SET question_import_max_file_mb = 1",
    ).run();
    try {
      const tooBig = `${GOOD_CSV}\n${'x'.repeat(1024 * 1024)}`;
      const res = await call('POST', '/api/question-bank/batch/parse', TOKEN, { format: 'csv', payload: tooBig });
      expect(res.status).toBe(400);
      expect(res.json.code).toBe('BANK_IMPORT_TOO_LARGE');
    } finally {
      db.prepare('UPDATE site_settings SET question_import_max_file_mb = NULL WHERE id = ?').run('global');
    }
  });

  it('未授权访问被拒绝', async () => {
    expect((await call('GET', '/api/question-bank/batch/template?format=csv', STUDENT_TOKEN)).status).toBe(403);
    expect(
      (await call('POST', '/api/question-bank/batch/parse', null, { format: 'csv', payload: GOOD_CSV })).status,
    ).toBeGreaterThanOrEqual(400);
    expect((await call('POST', '/api/question-bank/batch', STUDENT_TOKEN, { items: [] })).status).toBe(403);
  });
});
