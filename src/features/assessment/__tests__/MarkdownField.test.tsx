import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MarkdownField } from '../MarkdownField';
import { MarkdownText } from '../MarkdownText';
import { bankUrlTransform } from '../markdown-policy';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('题目 Markdown 渲染与输入（Issue IL01UJ）', () => {
  it('渲染多张图片与选项 Markdown，并拦截危险协议', () => {
    render(<MarkdownText text={'看 ![图一](https://example.com/a.png)\n\n![图二](/api/files/res_1)'} />);
    const images = screen.getAllByRole('img');
    expect(images).toHaveLength(2);
    expect(images[0].getAttribute('src')).toBe('https://example.com/a.png');
    expect(images[0].getAttribute('alt')).toBe('图一');
    expect(images[1].getAttribute('src')).toBe('/api/files/res_1');

    expect(bankUrlTransform('javascript:alert(1)', 'href')).toBe('');
    expect(bankUrlTransform('data:image/svg+xml;base64,PHN2Zz4=', 'src')).toBe('');
    expect(bankUrlTransform('data:image/png;base64,iVBORw0KGgo=', 'src')).toContain('data:image/png');
  });

  it('编辑/预览切换保持 aria-pressed 同步，插入图片后追加 Markdown', async () => {
    const onChange = vi.fn();
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({ fileUrl: '/api/files/res_new', success: true }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(<MarkdownField label="题干" value="原题" onChange={onChange} lang="zh" />);
    expect(screen.getByRole('textbox', { name: '题干' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '编辑' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '预览' }));
    expect(screen.getByRole('button', { name: '预览' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('region', { name: '题干 预览' })).toBeTruthy();

    // 打开编辑态后模拟选图（FileReader 在 jsdom 可用）
    fireEvent.click(screen.getByRole('button', { name: '编辑' }));
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], 'diagram.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(String(onChange.mock.calls[0][0])).toContain('![diagram.png](/api/files/res_new)');
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ accessScope: 'question', filename: 'diagram.png' });
  });
});
