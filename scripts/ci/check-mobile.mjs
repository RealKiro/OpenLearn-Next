#!/usr/bin/env node
/**
 * 移动端工程静态校验（Android + 鸿蒙）。
 *
 * 为什么需要它：这两套工程在本机/托管 runner 上都编不了（缺 Android SDK、
 * 缺 HarmonyOS SDK），而「资源名拼错」「页面路径写错」「JSON5 被写出注释」
 * 这类错误只有到编译期才暴露——那时已经花掉几分钟下载 Gradle 与依赖。
 * 这里用纯文本 + JSON 解析把这类错误提前到门禁阶段，几秒钟就能定位。
 *
 * 只做「引用能不能落地」这一件事：
 *   · Java 的 R.xxx.yyy 与 XML 的 @type/name 是否都有定义；
 *   · Manifest 里的 Activity 类、快捷方式目标是否存在；
 *   · 鸿蒙 main_pages / abilities.srcEntry / $media:$string:$color:$profile 是否落地；
 *   · 两端版本号是否与 package.json 同频。
 *
 * 用法：node scripts/ci/check-mobile.mjs
 * 退出码：0 = 通过；1 = 有问题（会逐条列出 file:line）。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ANDROID = join(ROOT, 'mobile/android');
const ANDROID_MAIN = join(ANDROID, 'app/src/main');
const HARMONY = join(ROOT, 'mobile/harmony');

const problems = [];
const checks = [];

function fail(file, line, message) {
  const where = line ? `${relative(ROOT, file)}:${line}` : relative(ROOT, file);
  problems.push(`${where}  ${message}`);
}

function pass(label) {
  checks.push(label);
}

function walk(dir, filter = () => true) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, filter));
    else if (filter(full)) out.push(full);
  }
  return out;
}

/** 取第 n 行（1 起）文本，用于报错定位。 */
function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

// ------------------------------------------------------------------ Android 资源

const VALUES_TAGS = new Map([
  ['string', 'string'],
  ['color', 'color'],
  ['style', 'style'],
  ['dimen', 'dimen'],
  ['bool', 'bool'],
  ['integer', 'integer'],
  ['string-array', 'array'],
  ['integer-array', 'array'],
  ['array', 'array'],
]);

function indexAndroidResources() {
  const resDir = join(ANDROID_MAIN, 'res');
  const defined = new Map(); // `${type}/${name}` -> 文件
  const add = (type, name, file) => defined.set(`${type}/${name}`, file);

  for (const file of walk(resDir, (f) => extname(f) === '.xml' || /\.(png|webp|jpg)$/.test(f))) {
    const rel = relative(resDir, file);
    const [dirName, ...rest] = rel.split(sep);
    const base = rest.join('/');
    if (dirName.startsWith('values')) {
      const text = readFileSync(file, 'utf8');
      for (const [tag, type] of VALUES_TAGS) {
        const re = new RegExp(`<${tag}\\s[^>]*?name\\s*=\\s*"([^"]+)"`, 'g');
        let m;
        while ((m = re.exec(text)) !== null) add(type, m[1], file);
      }
      continue;
    }
    // layout/drawable/mipmap-*/xml/raw 这类「文件名即资源名」的目录。
    const type = dirName.split('-')[0];
    if (!['layout', 'drawable', 'mipmap', 'xml', 'raw', 'anim', 'menu', 'color'].includes(type)) continue;
    const name = base
      .split('/')
      .pop()
      .replace(/\.[^.]+$/, '');
    add(type, name, file);
  }

  // @+id/xxx 只在布局与导航资源里声明。
  for (const file of walk(resDir, (f) => extname(f) === '.xml')) {
    const text = readFileSync(file, 'utf8');
    const re = /@\+id\/([A-Za-z0-9_]+)/g;
    let m;
    while ((m = re.exec(text)) !== null) add('id', m[1], file);
  }
  return defined;
}

function checkAndroidResources(defined) {
  const missing = [];

  // 1) Java 里的 R.xxx.yyy
  for (const file of walk(join(ANDROID_MAIN, 'java'), (f) => f.endsWith('.java'))) {
    const text = readFileSync(file, 'utf8');
    const re =
      /\bR\.(id|string|color|drawable|mipmap|layout|style|xml|dimen|bool|integer|array)\s*\.\s*([A-Za-z0-9_]+)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const key = `${m[1]}/${m[2]}`;
      if (!defined.has(key)) missing.push([file, lineOf(text, m.index), `引用了不存在的资源 R.${m[1]}.${m[2]}`]);
    }
  }

  // 2) XML 里的 @type/name（@android: 与 ?android: 不在本工程内，跳过）
  const xmlRef = /@(string|color|style|drawable|mipmap|layout|xml|dimen|bool|integer|array)\/([A-Za-z0-9_.]+)/g;
  for (const file of walk(ANDROID_MAIN, (f) => extname(f) === '.xml')) {
    const text = readFileSync(file, 'utf8');
    let m;
    while ((m = xmlRef.exec(text)) !== null) {
      const key = `${m[1]}/${m[2]}`;
      if (!defined.has(key)) missing.push([file, lineOf(text, m.index), `引用了不存在的资源 @${m[1]}/${m[2]}`]);
    }
  }

  if (missing.length === 0) {
    pass(`Android 资源引用（${defined.size} 个定义全部可达）`);
    return;
  }
  for (const [file, line, message] of missing) fail(file, line, message);
}

// ---------------------------------------------------------------- Android 清单

function androidNamespace() {
  const text = readFileSync(join(ANDROID, 'app/build.gradle.kts'), 'utf8');
  const m = text.match(/namespace\s*=\s*"([^"]+)"/);
  if (!m) {
    fail(join(ANDROID, 'app/build.gradle.kts'), 0, '没有 namespace，AGP 8 会直接失败');
    return null;
  }
  return m[1];
}

function checkAndroidManifest(namespace) {
  const manifest = join(ANDROID_MAIN, 'AndroidManifest.xml');
  if (!existsSync(manifest)) {
    fail(manifest, 0, '缺少 AndroidManifest.xml');
    return;
  }
  const text = readFileSync(manifest, 'utf8');

  const javaDir = join(ANDROID_MAIN, 'java');
  const expectedPackageDir = namespace ? join(javaDir, ...namespace.split('.')) : null;

  // 组件全限定名：以 . 开头表示相对 manifest 的 package（AGP 8 用 namespace）
  const componentRe = /android:name\s*=\s*"(\.[A-Za-z0-9_.]+)"/g;
  let m;
  let components = 0;
  while ((m = componentRe.exec(text)) !== null) {
    components++;
    const className = m[1].slice(1).replace(/\./g, '/');
    if (!expectedPackageDir || !existsSync(join(expectedPackageDir, `${className}.java`))) {
      fail(manifest, lineOf(text, m.index), `组件 ${m[1]} 在 ${namespace} 下找不到对应 Java 类`);
    }
  }

  // 快捷方式的目标 Activity 也要存在（错一个字母桌面快捷方式会静默失效）
  for (const file of walk(join(ANDROID_MAIN, 'res/xml'), (f) => f.endsWith('.xml'))) {
    const xml = readFileSync(file, 'utf8');
    const targetRe = /android:targetClass\s*=\s*"([^"]+)"/g;
    let t;
    while ((t = targetRe.exec(xml)) !== null) {
      // targetClass 写全限定名；转成 <package 目录>/<类名>.java 再判存在。
      const className = namespace && t[1].startsWith(`${namespace}.`) ? t[1].slice(namespace.length + 1) : t[1];
      const path = expectedPackageDir ? join(expectedPackageDir, `${className.replace(/\./g, '/')}.java`) : '';
      if (!path || !existsSync(path)) {
        fail(file, lineOf(xml, t.index), `快捷方式指向的 ${t[1]} 不存在`);
      }
    }
  }

  // 权限名写错不会编译失败，只会在运行期被系统忽略——这里顺手核对一遍。
  const KNOWN_PERMISSIONS = new Set([
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.POST_NOTIFICATIONS',
  ]);
  const permRe = /<uses-permission\s+android:name\s*=\s*"([^"]+)"/g;
  let p;
  while ((p = permRe.exec(text)) !== null) {
    if (!KNOWN_PERMISSIONS.has(p[1])) {
      fail(manifest, lineOf(text, p.index), `权限 ${p[1]} 不在白名单内，请确认拼写或补充白名单`);
    }
  }

  if (components === 0) fail(manifest, 0, 'Manifest 里没有任何 Activity 组件');
  pass(`Android 清单（${components} 个组件、${namespace}）`);
}

// ---------------------------------------------------------------------- 鸿蒙

/** 鸿蒙的 JSON5 在这里被当作严格 JSON 使用（inject 脚本也这么假设）。 */
function readJsonLike(file, label) {
  if (!existsSync(file)) {
    fail(file, 0, `缺少 ${label}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    fail(file, 0, `${label} 不是严格 JSON（inject 脚本依赖 JSON.parse）：${err.message}`);
    return null;
  }
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function harmonyResourceExists(kind, name, baseDirs) {
  for (const dir of baseDirs) {
    if (kind === 'media') {
      if (['png', 'svg', 'jpg', 'webp', 'gif'].some((ext) => existsSync(join(dir, 'media', `${name}.${ext}`)))) {
        return true;
      }
      continue;
    }
    if (kind === 'profile') {
      // profile 是「文件名即资源名」，内容由各自的使用方校验（如 main_pages）。
      if (existsSync(join(dir, 'profile', `${name}.json`))) return true;
      continue;
    }
    const file = join(dir, 'element', `${kind}.json`);
    if (!existsSync(file)) continue;
    try {
      const json = JSON.parse(readFileSync(file, 'utf8'));
      const list = json[kind];
      if (Array.isArray(list) && list.some((item) => item.name === name)) return true;
    } catch {
      // element 解析失败会在别处单独报错，这里不重复。
    }
  }
  return false;
}

function checkHarmony() {
  const appJson = readJsonLike(join(HARMONY, 'AppScope/app.json5'), 'AppScope/app.json5');
  const moduleJson = readJsonLike(join(HARMONY, 'entry/src/main/module.json5'), 'entry/src/main/module.json5');
  const pagesJson = readJsonLike(
    join(HARMONY, 'entry/src/main/resources/base/profile/main_pages.json'),
    'main_pages.json',
  );
  readJsonLike(join(HARMONY, 'build-profile.json5'), 'build-profile.json5');
  readJsonLike(join(HARMONY, 'oh-package.json5'), 'oh-package.json5');
  readJsonLike(join(HARMONY, 'entry/oh-package.json5'), 'entry/oh-package.json5');
  readJsonLike(join(HARMONY, 'entry/build-profile.json5'), 'entry/build-profile.json5');

  const appRes = join(HARMONY, 'AppScope/resources/base');
  const entryRes = join(HARMONY, 'entry/src/main/resources/base');
  const resDirs = [entryRes, appRes];
  const mainDir = join(HARMONY, 'entry/src/main');

  // 1) app.json5 的 icon / label
  if (appJson?.app) {
    for (const [field, kind] of [
      ['icon', 'media'],
      ['label', 'string'],
    ]) {
      const value = appJson.app[field];
      const parsed = typeof value === 'string' ? value.match(/^\$(\w+):(.+)$/) : null;
      if (!parsed) {
        fail(join(HARMONY, 'AppScope/app.json5'), 0, `app.${field} 不是 $type:name 形式：${value}`);
        continue;
      }
      if (!harmonyResourceExists(kind, parsed[2], resDirs)) {
        fail(join(HARMONY, 'AppScope/app.json5'), 0, `app.${field} 指向的 $${kind}:${parsed[2]} 不存在`);
      }
    }
  }

  // 2) module.json5：profile / abilities
  if (moduleJson?.module) {
    const mod = moduleJson.module;
    if (typeof mod.pages === 'string') {
      const parsed = mod.pages.match(/^\$profile:(.+)$/);
      if (!parsed) {
        fail(join(HARMONY, 'entry/src/main/module.json5'), 0, `module.pages 不是 $profile:xxx 形式：${mod.pages}`);
      } else if (!existsSync(join(entryRes, 'profile', `${parsed[1]}.json`))) {
        fail(join(HARMONY, 'entry/src/main/module.json5'), 0, `module.pages 指向的 profile/${parsed[1]}.json 不存在`);
      }
    }
    if (typeof mod.description === 'string' && mod.description.startsWith('$string:')) {
      const name = mod.description.slice('$string:'.length);
      if (!harmonyResourceExists('string', name, resDirs)) {
        fail(join(HARMONY, 'entry/src/main/module.json5'), 0, `module.description 指向的 $string:${name} 不存在`);
      }
    }

    const abilities = Array.isArray(mod.abilities) ? mod.abilities : [];
    if (abilities.length === 0) {
      fail(join(HARMONY, 'entry/src/main/module.json5'), 0, 'module.abilities 为空，安装后没有入口');
    }
    for (const ability of abilities) {
      const entry = typeof ability.srcEntry === 'string' ? ability.srcEntry.replace(/^\.\//, '') : '';
      if (!entry || !existsSync(join(mainDir, entry))) {
        fail(
          join(HARMONY, 'entry/src/main/module.json5'),
          0,
          `ability ${ability.name} 的 srcEntry 不存在：${ability.srcEntry}`,
        );
      }
      for (const [field, kind] of [
        ['icon', 'media'],
        ['startWindowIcon', 'media'],
        ['label', 'string'],
        ['description', 'string'],
        ['startWindowBackground', 'color'],
      ]) {
        const value = ability[field];
        if (typeof value !== 'string' || !value.startsWith('$')) continue;
        const parsed = value.match(/^\$(\w+):(.+)$/);
        if (!parsed) continue;
        if (!harmonyResourceExists(kind, parsed[2], resDirs)) {
          fail(
            join(HARMONY, 'entry/src/main/module.json5'),
            0,
            `ability ${ability.name}.${field} 指向的 ${value} 不存在`,
          );
        }
      }
    }
  }

  // 3) main_pages 里声明的页面必须真的存在
  const pages = Array.isArray(pagesJson?.src) ? pagesJson.src : [];
  if (pages.length === 0) fail(join(entryRes, 'profile/main_pages.json'), 0, 'main_pages.json 没有声明任何页面');
  for (const page of pages) {
    if (!existsSync(join(mainDir, 'ets', `${page}.ets`))) {
      fail(join(entryRes, 'profile/main_pages.json'), 0, `页面 ${page} 对应的 ets 文件不存在`);
    }
  }

  // 4) 图标必须是合法 PNG：鸿蒙不接受矢量图标，空文件/占位符会在打包时才报错
  for (const icon of [
    'AppScope/resources/base/media/app_icon.png',
    'entry/src/main/resources/base/media/app_icon.png',
    'entry/src/main/resources/base/media/startIcon.png',
  ]) {
    const file = join(HARMONY, icon);
    if (!existsSync(file)) {
      fail(file, 0, '缺少图标（可用 scripts/ci/gen-app-icon.mjs 生成）');
      continue;
    }
    const head = readFileSync(file).subarray(0, 8);
    if (!head.equals(PNG_SIGNATURE)) fail(file, 0, '不是合法 PNG（文件头不对）');
    if (statSync(file).size < 512) fail(file, 0, '图标文件过小，可能是空占位');
  }

  // 5) 地址注入依赖标记区间，被改掉会让 CI 静默出「连不上任何服务器」的包
  const indexEts = join(mainDir, 'ets/pages/Index.ets');
  if (!existsSync(indexEts)) {
    fail(indexEts, 0, '缺少首页 Index.ets');
  } else {
    const text = readFileSync(indexEts, 'utf8');
    for (const marker of ['BUILD_INJECT_DEFAULT_SERVER_URL_START', 'BUILD_INJECT_DEFAULT_SERVER_URL_END']) {
      if (!text.includes(marker)) fail(indexEts, 0, `缺少注入标记 ${marker}，inject-mobile-config 会失败`);
    }
  }

  pass(`鸿蒙工程（${abilitiesCount(moduleJson)} 个 ability、${pages.length} 个页面）`);
}

function abilitiesCount(moduleJson) {
  const abilities = moduleJson?.module?.abilities;
  return Array.isArray(abilities) ? abilities.length : 0;
}

// ---------------------------------------------------------------- 版本一致性

function checkVersionConsistency() {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.version;
  const targets = [
    ['mobile/harmony/AppScope/app.json5', (json) => json?.app?.versionName],
    ['mobile/harmony/oh-package.json5', (json) => json?.version],
    ['mobile/harmony/entry/oh-package.json5', (json) => json?.version],
  ];
  for (const [file, pick] of targets) {
    const path = join(ROOT, file);
    if (!existsSync(path)) continue;
    let value;
    try {
      value = pick(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
      continue; // JSON 结构问题已在鸿蒙段落报过
    }
    if (value !== version) {
      fail(path, 0, `版本号 ${value} 与 package.json 的 ${version} 不一致（CI 会注入，但仓库内应保持同频）`);
    }
  }

  // versionCode 必须与注入脚本同一算法，否则覆盖安装会失败
  const appJson = JSON.parse(readFileSync(join(HARMONY, 'AppScope/app.json5'), 'utf8'));
  const [major = 0, minor = 0, patch = 0] = String(version)
    .split('-')[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const expectedCode = major * 10_000 + minor * 100 + patch;
  if (appJson?.app?.versionCode !== expectedCode) {
    fail(
      join(HARMONY, 'AppScope/app.json5'),
      0,
      `versionCode ${appJson?.app?.versionCode} 与算法结果 ${expectedCode} 不一致`,
    );
  }
  pass(`版本一致性（${version} / versionCode ${expectedCode}）`);
}

// ---------------------------------------------------------------------- 主流程

function main() {
  if (!existsSync(ANDROID) || !existsSync(HARMONY)) {
    console.error('[check-mobile] 找不到 mobile/android 或 mobile/harmony');
    process.exit(1);
  }

  const namespace = androidNamespace();
  const defined = indexAndroidResources();
  checkAndroidResources(defined);
  checkAndroidManifest(namespace);
  checkHarmony();
  checkVersionConsistency();

  for (const label of checks) console.log(`[check-mobile] OK  ${label}`);

  if (problems.length > 0) {
    console.error(`\n[check-mobile] 发现 ${problems.length} 个问题：`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log('[check-mobile] PASS');
}

main();
