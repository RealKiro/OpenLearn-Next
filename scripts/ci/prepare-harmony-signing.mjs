#!/usr/bin/env node
/**
 * 把 HarmonyOS 签名材料写进工程（仅自建 runner 上有 Secrets 时执行）。
 *
 * 为什么单独一步：鸿蒙的 .hap 必须签名才能安装，而签名材料（.p12 / .cer / .p7b）
 * 属于发布者侧私密资产，不能入库；build-profile.json5 又要引用它们的相对路径。
 * 所以运行时把 material 落到 mobile/harmony/signing/（已被 .gitignore 忽略），
 * 再把 signingConfigs 写进内存里的 build-profile.json5。
 *
 * 需要的环境变量（全部来自 CI Secrets，缺任意一个就跳过并明确告知）：
 *   HARMONY_KEYSTORE_BASE64    .p12 的 base64
 *   HARMONY_CERT_BASE64        .cer 的 base64
 *   HARMONY_PROFILE_BASE64     .p7b（AppGallery Connect 的发布/调试 profile）的 base64
 *   HARMONY_KEY_ALIAS          密钥别名，默认 openlearn
 *   HARMONY_KEYSTORE_PASSWORD  密钥库口令
 *   HARMONY_KEY_PASSWORD       密钥口令（不填则复用密钥库口令）
 *
 * 签名算法默认 SHA256withECDSA（AGC 签发的 .p12 都是 ECC），可用
 * HARMONY_SIGN_ALG 覆盖（如 SHA256withRSA）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HARMONY_ROOT = join(ROOT, 'mobile/harmony');
const SIGNING_DIR = join(HARMONY_ROOT, 'signing');
const BUILD_PROFILE = join(HARMONY_ROOT, 'build-profile.json5');

function env(name) {
  return (process.env[name] || '').trim();
}

function decode(name, target) {
  const base64 = env(name);
  if (!base64) return null;
  const data = base64.replace(/\s+/g, '');
  const buffer = Buffer.from(data, 'base64');
  if (buffer.length === 0) {
    throw new Error(`${name} 解码后为空，请检查 Secrets 内容是否为 base64`);
  }
  writeFileSync(target, buffer);
  console.log(`[harmony-signing] ${name} → ${target} (${buffer.length} 字节)`);
  return target;
}

if (!existsSync(BUILD_PROFILE)) {
  throw new Error(`缺少 ${BUILD_PROFILE}`);
}

const keystore = env('HARMONY_KEYSTORE_BASE64');
const cert = env('HARMONY_CERT_BASE64');
const profile = env('HARMONY_PROFILE_BASE64');
const storePassword = env('HARMONY_KEYSTORE_PASSWORD');
const keyAlias = env('HARMONY_KEY_ALIAS') || 'openlearn';
const keyPassword = env('HARMONY_KEY_PASSWORD') || storePassword;
const signAlg = env('HARMONY_SIGN_ALG') || 'SHA256withECDSA';

if (!keystore || !cert || !profile || !storePassword) {
  console.log(
    '[harmony-signing] 未提供完整签名材料，跳过注入：产物将是 unsigned，仅可用于本地验证，无法安装。\n' +
      '  需要的 Secrets：HARMONY_KEYSTORE_BASE64 / HARMONY_CERT_BASE64 / HARMONY_PROFILE_BASE64 / HARMONY_KEYSTORE_PASSWORD',
  );
  process.exit(0);
}

mkdirSync(SIGNING_DIR, { recursive: true });
decode('HARMONY_KEYSTORE_BASE64', join(SIGNING_DIR, 'openlearn.p12'));
decode('HARMONY_CERT_BASE64', join(SIGNING_DIR, 'openlearn.cer'));
decode('HARMONY_PROFILE_BASE64', join(SIGNING_DIR, 'openlearn.p7b'));

// build-profile.json5 是 JSON5，但本仓库里写的是「无注释、无尾逗号」的子集，
// 直接 JSON.parse 往返即可，避免用正则拼字符串把文件结构弄坏。
const raw = readFileSync(BUILD_PROFILE, 'utf8');
let profileJson;
try {
  profileJson = JSON.parse(raw);
} catch (err) {
  throw new Error(`build-profile.json5 不再是可 JSON.parse 的子集：${err.message}`);
}

profileJson.app = profileJson.app || {};
profileJson.app.signingConfigs = [
  {
    name: 'default',
    type: 'HarmonyOS',
    material: {
      // 相对 mobile/harmony 的路径：hvigor 以工程根为基准解析 material。
      certpath: './signing/openlearn.cer',
      storePassword,
      keyAlias,
      keyPassword,
      profile: './signing/openlearn.p7b',
      signAlg,
      storeFile: './signing/openlearn.p12',
    },
  },
];

const products = profileJson.app.products || [];
for (const product of products) {
  if (product.name === 'default') {
    product.signingConfig = 'default';
  }
}
profileJson.app.products = products;

writeFileSync(BUILD_PROFILE, `${JSON.stringify(profileJson, null, 2)}\n`, 'utf8');
console.log('[harmony-signing] build-profile.json5 已写入 signingConfigs（signingConfig=default）');
