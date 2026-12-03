import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { v7 as uuidv7 } from 'uuid';
import { IDatabaseToken } from '@openlearn/plugin-sdk';
import type { PluginContext } from '@openlearn/plugin-sdk';
import { decryptApiKey, looksLikeCiphertext } from '../core/di/api-key-crypto.js';
import { resolveDataDir } from '../core/db/backup-paths.js';
// IL00IP：课件元数据统一写入口。
import { insertCoursewareRow } from '../core/db/courseware-meta.js';
import { fetchAiProviderResponse } from '../core/ai/utils/fetch-with-retry.js';
import { buildOpenAIChatUrl, validateAiProviderUrl } from '../core/ai/utils/redirect-guard.js';

interface StoredAIProvider {
  id: string;
  name: string;
  api_url: string;
  api_key: string;
  model_name: string;
}

export function hasDataSubmission(htmlContent: string): boolean {
  // Check for LMS methods or postMessage calls
  return /LMS\.submit|LMS\.finish|LMS_SUBMIT|LMS_FINISH|parent\.postMessage|window\.parent\.postMessage/i.test(
    htmlContent,
  );
}

export function hasScoreDisplay(htmlContent: string): boolean {
  // Match common score display terms
  return /score|grade|point|得分|成绩|分数|百分/i.test(htmlContent);
}

export function cleanHtmlOutput(text: string): string {
  let cleaned = text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```[a-zA-Z]*\n/, '');
    cleaned = cleaned.replace(/\n```$/, '');
  }
  return cleaned.trim();
}

export async function injectScoreSubmissionUsingAI(db: any, htmlContent: string): Promise<string> {
  const prompt = `You are a professional web developer. Your task is to safely and minimally modify the provided HTML content of an interactive courseware to automatically submit/report the student's score to the LMS/parent window.

Requirements:
1. Find where the score or grade is calculated, displayed, or updated in the HTML (usually in <script> blocks, e.g. when checking answers, rendering results, or clicking submit/finish).
2. Inject a call to 'LMS.submit({ score: Number(scoreVal), completion: 1 })' at the exact place where the score becomes available or is displayed. Ensure that 'scoreVal' is parsed as a number.
3. If there is already a custom submission/result showing button (e.g. "Check answers", "Submit", "完成"), also ensure that clicking that button triggers the 'LMS.submit' call.
4. If there is a score display element (like <div id="score">), you can listen to its content changes or modify the function that updates its text to trigger 'LMS.submit'.
5. Make the modification safe, limited, and minimal. Do not rewrite the entire structure. Keep all styling, styles, and other scripts intact.
6. Return ONLY the modified HTML code. Do not wrap it in markdown code blocks, do not write explanations. Just output the raw modified HTML.

Here is the original HTML code:
${htmlContent}
`;

  let text: string;
  const provider = db
    .prepare(
      'SELECT id, name, api_url, api_key, model_name FROM ai_providers WHERE api_key IS NOT NULL AND api_key != "" LIMIT 1',
    )
    .get() as StoredAIProvider | undefined;

  if (provider && provider.api_key && provider.api_key.trim()) {
    const apiKey = decryptApiKey(provider.api_key.trim());
    if (!apiKey || looksLikeCiphertext(apiKey)) {
      throw new Error('AI 提供商密钥解密失败，请检查 ENCRYPTION_KEY 配置或重新保存密钥。');
    }

    const urlCheck = validateAiProviderUrl(provider.api_url);
    if (!urlCheck.valid) {
      throw new Error(`Unsafe AI provider API URL: ${urlCheck.reason || 'Blocked'}`);
    }
    const chatUrl = buildOpenAIChatUrl(provider.api_url);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    };

    const response = await fetchAiProviderResponse(chatUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: provider.model_name,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2,
        max_tokens: 8192,
      }),
      timeoutMs: 60_000,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`AI request failed (${response.status}): ${errorText}`);
    }

    const data = await response.json();
    text = data.choices?.[0]?.message?.content?.trim() || '';
  } else {
    throw new Error('未配置可用的 AI 提供商。请前往「系统管理 -> AI 配置」添加并配置大模型服务。');
  }

  return cleanHtmlOutput(text);
}

export const AiSubmitInjectorPlugin = {
  manifest: {
    id: '@openlearn/plugin-ai-submit-injector',
    name: 'AI 提交注入器插件',
    version: '1.0.0',
    main: 'index.js',
    requires: [
      '@openlearn/core:IEventBusService@^1.0.0',
      '@openlearn/core:IDatabase@^1.0.0',
      '@openlearn/core:IAIService@^1.0.0',
    ],
    capabilitiesProposed: [],
    engines: { openlearn: '>=0.2.5' },
  },
  activate: async (ctx: PluginContext) => {
    const eventBus = ctx.services.eventBus;
    const db = await ctx.resolve(IDatabaseToken);
    const aiService = ctx.services.ai;

    await eventBus.subscribe('courseware.uploaded', async (event: any) => {
      const payload = event.payload;
      if (!payload || !payload.uuid || !payload.entry || payload.name?.startsWith('[自动提交版]')) {
        return;
      }

      const baseCoursewareDir = path.resolve(resolveDataDir(), 'storage', 'courseware');
      const sourceDir = path.resolve(baseCoursewareDir, String(payload.uuid));
      if (!sourceDir.startsWith(baseCoursewareDir + path.sep)) {
        return;
      }
      const filePath = path.resolve(sourceDir, String(payload.entry));
      if (!filePath.startsWith(sourceDir + path.sep) || !fs.existsSync(filePath)) {
        return;
      }

      try {
        const htmlContent = fs.readFileSync(filePath, 'utf-8');
        if (!hasDataSubmission(htmlContent) && hasScoreDisplay(htmlContent)) {
          const prompt = `You are a professional web developer. Your task is to safely and minimally modify the provided HTML content of an interactive courseware to automatically submit/report the student's score to the LMS/parent window.

Requirements:
1. Find where the score or grade is calculated, displayed, or updated in the HTML (usually in <script> blocks, e.g. when checking answers, rendering results, or clicking submit/finish).
2. Inject a call to 'LMS.submit({ score: Number(scoreVal), completion: 1 })' at the exact place where the score becomes available or is displayed. Ensure that 'scoreVal' is parsed as a number.
3. If there is already a custom submission/result showing button (e.g. "Check answers", "Submit", "完成"), also ensure that clicking that button triggers the 'LMS.submit' call.
4. If there is a score display element (like <div id="score">), you can listen to its content changes or modify the function that updates its text to trigger 'LMS.submit'.
5. Make the modification safe, limited, and minimal. Do not rewrite the entire structure. Keep all styling, styles, and other scripts intact.
6. Return ONLY the modified HTML code. Do not wrap it in markdown code blocks, do not write explanations. Just output the raw modified HTML.

Here is the original HTML code:
${htmlContent}
`;
          const responseText = await aiService.generateText(prompt);
          const modified = cleanHtmlOutput(responseText);

          if (modified && modified !== htmlContent) {
            const newUuid = uuidv7();
            const newCwId = 'cw_' + crypto.randomBytes(8).toString('hex');
            const newStorageDir = path.resolve(baseCoursewareDir, newUuid);
            const destFile = path.resolve(newStorageDir, String(payload.entry));
            if (!destFile.startsWith(newStorageDir + path.sep)) {
              return;
            }
            fs.mkdirSync(path.dirname(destFile), { recursive: true });
            fs.writeFileSync(destFile, modified);

            // 派生版本继承源课件的元数据（原始文件名 / 上传者），大小按改写后的内容重算。
            const sourceRow = db
              .prepare('SELECT original_name, uploader_id, uploader_name FROM courseware WHERE uuid = ?')
              .get(String(payload.uuid)) as
              { original_name?: string | null; uploader_id?: string | null; uploader_name?: string | null } | undefined;

            insertCoursewareRow(db, {
              id: newCwId,
              uuid: newUuid,
              name: `[自动提交版] ${payload.name}`,
              type: 'html',
              entry: payload.entry,
              createdAt: Date.now() + 10,
              originalName: sourceRow?.original_name || payload.name,
              sizeBytes: Buffer.byteLength(modified, 'utf8'),
              uploaderId: sourceRow?.uploader_id || '',
              uploaderName: sourceRow?.uploader_name || '',
            });

            await eventBus.publish({
              id: uuidv7(),
              type: 'courseware.uploaded',
              source: 'ai.submit-injector',
              payload: { id: newCwId, uuid: newUuid, name: `[自动提交版] ${payload.name}`, entry: payload.entry },
              timestamp: Date.now() + 10,
              correlationId: event.id,
            });
          }
        }
      } catch (err) {
        console.error('[AI Submit Injector Plugin] Error handling upload:', err);
      }
    });
  },
  deactivate: async () => {
    // Handlers automatically disposed by ResourceTracker
  },
};
