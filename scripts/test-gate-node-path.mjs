/**
 * pnpm 的 `node_modules/.bin/*` shell shim 会把
 * `node_modules/.pnpm/node_modules` 写进 NODE_PATH。
 *
 * 隔离安装下，传递依赖（例如 express 依赖的 proxy-addr）只出现在这个 hoist
 * 目录，不会提升到仓库根的 node_modules。测试入口改用 process.execPath 直接
 * 启动 Vitest 本体后，shim 不再执行；不把该目录补回去，测试里的
 * `require('proxy-addr/package.json')` 就会 MODULE_NOT_FOUND。
 */
import fs from 'node:fs';
import path from 'node:path';

/** @param {string} root */
export function pnpmHoistedNodeModules(root) {
  return path.resolve(root, 'node_modules', '.pnpm', 'node_modules');
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {string} root
 * @returns {NodeJS.ProcessEnv}
 */
export function withPnpmHoistedNodePath(env, root) {
  const hoisted = pnpmHoistedNodeModules(root);
  if (!fs.existsSync(hoisted)) return env;

  const parts = (env.NODE_PATH ?? '').split(path.delimiter).filter(Boolean);
  if (parts.some((part) => samePath(part, hoisted))) return env;

  return {
    ...env,
    NODE_PATH: [hoisted, ...parts].join(path.delimiter),
  };
}

/** @param {string} left @param {string} right */
function samePath(left, right) {
  const resolvedLeft = path.resolve(left);
  const resolvedRight = path.resolve(right);
  if (resolvedLeft === resolvedRight) return true;
  try {
    return fs.realpathSync(resolvedLeft) === fs.realpathSync(resolvedRight);
  } catch {
    return false;
  }
}
