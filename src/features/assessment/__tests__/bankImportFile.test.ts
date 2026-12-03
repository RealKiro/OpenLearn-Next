import { describe, it, expect } from 'vitest';
import { bytesToBase64, readBankImportFile } from '../bankImportFile';

/** jsdom 的 File 没有 arrayBuffer()，这里用最小桩替代。 */
function fakeFile(name: string, text: string, bytes?: Uint8Array): File {
  return {
    name,
    text: async () => text,
    arrayBuffer: async () => (bytes ?? new TextEncoder().encode(text)).buffer,
  } as unknown as File;
}

describe('题库批量导入文件读取（Issue IL011H）', () => {
  it('CSV 直接读文本', async () => {
    await expect(readBankImportFile(fakeFile('bank.CSV', 'type,stem\nsingle_choice,题干'))).resolves.toEqual({
      format: 'csv',
      payload: 'type,stem\nsingle_choice,题干',
    });
  });

  it('XLSX 读成 base64，分块编码不丢字节', async () => {
    const bytes = new Uint8Array(0x9000).fill(0x61);
    const expected = btoa(String.fromCharCode(...bytes));
    expect(bytesToBase64(bytes)).toBe(expected);
    await expect(readBankImportFile(fakeFile('bank.xlsx', '', bytes))).resolves.toEqual({
      format: 'xlsx',
      payload: expected,
    });
  });

  it('其他扩展名被拒绝', async () => {
    await expect(readBankImportFile(fakeFile('bank.doc', 'x'))).rejects.toThrow('.csv');
  });
});
