#!/usr/bin/env node
/**
 * 把发布版本号与默认服务器地址注入移动端工程。
 *
 * 为什么是「就地改写源文件」而不是在 shell 里 sed：Android 的版本号要算成
 * versionCode 整数，鸿蒙的 app.json5 与 Index.ets 是两种不同语法（JSON5 / ArkTS），
 * 集中在一个有校验的脚本里，出错时能直接报「哪一行没匹配上」。
 *
 * 用法：
 *   node scripts/ci/inject-mobile-config.mjs --version=0.8.0 --server-url=https://school.example.com
 *
 * --server-url 留空是默认行为：壳首启进「设置服务器」页，由使用者填写。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const version = getArg('version', '');
const serverUrl = getArg('server-url', '').trim();

if (!/^\d+\.\d+\.\d+/.test(version)) {
  throw new Error(`--version 需要形如 0.8.0 的版本号，收到：${JSON.stringify(version)}`);
}
if (serverUrl && !/^https?:\/\//.test(serverUrl)) {
  throw new Error(`--server-url 需要 http:// 或 https:// 开头，收到：${JSON.stringify(serverUrl)}`);
}

/** 与 Android 侧 versionCodeOf() 同一套算法：major*10000 + minor*100 + patch。 */
function versionCodeOf(semver) {
  const core = semver.split('-')[0].split('+')[0];
  const [major = 0, minor = 0, patch = 0] = core.split('.').map((part) => Number.parseInt(part, 10) || 0);
  return major * 10_000 + minor * 100 + patch;
}

const versionCode = versionCodeOf(version);
if (versionCode > 2_100_000_000) {
  throw new Error(`versionCode ${versionCode} 超出 Android 上限`);
}

function replaceOrThrow(file, pattern, replacement, label) {
  const path = join(ROOT, file);
  if (!existsSync(path)) {
    throw new Error(`缺少文件：${file}`);
  }
  const before = readFileSync(path, 'utf8');
  if (!pattern.test(before)) {
    throw new Error(`${file} 里找不到${label}，注入失败（源文件结构可能变了）`);
  }
  const after = before.replace(pattern, replacement);
  if (after !== before) {
    writeFileSync(path, after, 'utf8');
    console.log(`[inject] ${file} ← ${label}`);
  }
  return after;
}

// ---------------------------------------------------------------- 鸿蒙

replaceOrThrow(
  'mobile/harmony/AppScope/app.json5',
  /"versionCode":\s*\d+/,
  `"versionCode": ${versionCode}`,
  ' versionCode 字段',
);

replaceOrThrow(
  'mobile/harmony/AppScope/app.json5',
  /"versionName":\s*"[^"]*"/,
  `"versionName": "${version}"`,
  ' versionName 字段',
);

// 默认地址走标记区间，避免误改到别处的字符串常量。
replaceOrThrow(
  'mobile/harmony/entry/src/main/ets/pages/Index.ets',
  /(\/\/ BUILD_INJECT_DEFAULT_SERVER_URL_START\n)[\s\S]*?(\n\/\/ BUILD_INJECT_DEFAULT_SERVER_URL_END)/,
  `$1const DEFAULT_SERVER_URL: string = '${serverUrl}';$2`,
  '默认服务器地址区间',
);

replaceOrThrow('mobile/harmony/oh-package.json5', /"version":\s*"[^"]*"/, `"version": "${version}"`, ' version 字段');

replaceOrThrow(
  'mobile/harmony/entry/oh-package.json5',
  /"version":\s*"[^"]*"/,
  `"version": "${version}"`,
  ' version 字段',
);

// ---------------------------------------------------------------- Android
// 版本与地址由 gradle 的 -PappVersion / -PserverUrl 传入（见 app/build.gradle.kts），
// 这里只做一次「参数确实能进到构建里」的前置校验，避免 CI 里静默出一个 0.0.0 的包。
const androidBuildFile = join(ROOT, 'mobile/android/app/build.gradle.kts');
const androidBuildScript = readFileSync(androidBuildFile, 'utf8');
for (const property of ['appVersion', 'serverUrl', 'defaultConfig']) {
  if (!androidBuildScript.includes(property)) {
    throw new Error(`mobile/android/app/build.gradle.kts 里缺少 ${property}，构建参数会失效`);
  }
}

console.log(`[inject] version=${version} versionCode=${versionCode} serverUrl=${serverUrl || '(首启填写)'}`);
