/** 题干 / 选项的只读 Markdown 渲染（统一 URL 白名单，Issue IL01UJ）。 */
import React from 'react';
import ReactMarkdown from 'react-markdown';
import { bankUrlTransform } from './markdown-policy.js';

interface Props {
  text: string;
  className?: string;
}

export function MarkdownText({ text, className = '' }: Props) {
  return (
    <div className={`[&_img]:max-w-full [&_img]:h-auto [&_p]:m-0 ${className}`}>
      <ReactMarkdown urlTransform={bankUrlTransform}>{String(text ?? '')}</ReactMarkdown>
    </div>
  );
}
