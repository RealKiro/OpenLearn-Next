#!/usr/bin/env node
/**
 * 汇总发布资产：SHA256SUMS + build-manifest.json + RELEASE_NOTES.md。
 *
 * 为什么单独成一步：各平台 matrix job 只知道自己那一份产物。Release 需要的
 * 「同一版本所有平台的清单 + 校验和」必须等资产汇合后再算，不能在每个 job 里算。
 *
 * 用法：
 *   node scripts/ci/finalize-release.mjs --assets-dir=dist/release \
 *     --version=0.8.0 --tag=v0.8.0 --sha=<git-sha>
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const assetsDir = resolve(getArg('assets-dir', 'dist/release'));
if (!existsSync(assetsDir)) throw new Error(`资产目录不存在：${assetsDir}`);

const version = getArg('version', JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version);
const tag = getArg('tag', `v${version}`);
const sha = getArg('sha', process.env.GITHUB_SHA || process.env.GITEE_COMMIT || 'unknown');

// 移动端产物一并纳入校验和：.apk/.aab（Android）、.hap/.app（鸿蒙）。
const ASSET_SUFFIXES = ['.tar.gz', '.zip', '.deb', '.rpm', '.pkg', '.apk', '.aab', '.hap', '.app', '.sha256'];
const skipNames = new Set(['SHA256SUMS', 'build-manifest.json', 'RELEASE_NOTES.md']);
const assets = readdirSync(assetsDir)
  .filter((name) => !skipNames.has(name) && statSync(join(assetsDir, name)).isFile())
  .filter((name) => ASSET_SUFFIXES.some((suffix) => name.endsWith(suffix)))
  .sort();

if (assets.length === 0) throw new Error(`${assetsDir} 下没有可发布的资产`);

const checksumLines = [];
const manifestAssets = [];
for (const name of assets) {
  const path = join(assetsDir, name);
  const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
  checksumLines.push(`${hash}  ${name}`);
  manifestAssets.push({ name, size: statSync(path).size, sha256: hash });
}

writeFileSync(join(assetsDir, 'SHA256SUMS'), `${checksumLines.join('\n')}\n`, 'utf8');
writeFileSync(
  join(assetsDir, 'build-manifest.json'),
  `${JSON.stringify(
    {
      product: 'openlearn-next',
      version,
      tag,
      gitSha: sha,
      generatedAt: new Date().toISOString(),
      assetCount: assets.length,
      assets: manifestAssets,
    },
    null,
    2,
  )}\n`,
  'utf8',
);

function changelogSection(changelog, targetVersion) {
  const escaped = targetVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = changelog.match(new RegExp(`^##\\s+\\[${escaped}\\][^\\n]*\\n([\\s\\S]*?)(?=^##\\s|(?![\s\S]))`, 'm'));
  return match ? match[1].trim() : '';
}

const hasAndroid = assets.some((name) => name.endsWith('.apk'));
const hasHarmony = assets.some((name) => name.endsWith('.hap'));

const mobileLines = [];
if (hasAndroid) {
  mobileLines.push(
    '- `*-android-universal.apk`：Android 平板 / 教室一体机（API 26+）。安装后首启填写服务器地址，',
    '  长按桌面图标可随时「切换服务器」；换教室、换学校都不需要重装。',
    '- `*-android-debug.apk`：调试包，可与正式包共存。',
  );
}
if (hasHarmony) {
  mobileLines.push(
    '- `*-harmony-default.hap`：HarmonyOS NEXT。必须用 AGC 签发的证书签名后才能安装，',
    '  签名材料（.p12 / .cer / .p7b）属于发布者侧资产，不随仓库分发。',
  );
}
if (hasAndroid) {
  mobileLines.push('- `*-android-universal.aab`：上架应用商店用的 App Bundle。');
}

const notesPath = join(assetsDir, 'RELEASE_NOTES.md');
const overwriteNotes = getArg('overwrite-notes', 'false') === 'true';
if (!existsSync(notesPath) || overwriteNotes) {
  const changelogPath = join(ROOT, 'CHANGELOG.md');
  const notes = existsSync(changelogPath) ? changelogSection(readFileSync(changelogPath, 'utf8'), version) : '';
  const body = [
    `## OpenLearn Next ${version}`,
    '',
    notes || `_CHANGELOG.md 中没有 [${version}] 段，请补充发布说明。_`,
    '',
    '### 下载',
    '',
    '各平台运行包与安装包见下方资产；`SHA256SUMS` 提供全部文件的校验和。',
    '',
    '### 运行要求',
    '',
    '运行包已内置 Node.js 与对应 ABI 的原生模块，无需预装 Node。Linux 安装包默认安装到',
    '`/opt/openlearn-next`，服务环境变量放在 `/etc/openlearn-next.env`。',
    '',
    ...(mobileLines.length > 0
      ? [
          '### 平板 / 大屏客户端',
          '',
          ...mobileLines,
          '',
          '客户端只是「原生壳 + 系统 WebView」：页面与服务端仍由同一份 Web 应用提供。',
          '公开课时建议把服务端跑在教室主机（完全离线），平板与大屏走局域网访问；',
          '校园网统一部署时，在壳里填写学校域名即可。',
          '',
        ]
      : []),
  ].join('\n');
  writeFileSync(notesPath, body, 'utf8');
}

console.log(`[finalize] ${tag}: ${assets.length} 个资产`);
for (const line of checksumLines) console.log(`  ${line}`);
