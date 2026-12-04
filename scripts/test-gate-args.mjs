/**
 * 判断参数是否把 Vitest 缩小到明确的文件 / 目录。
 *
 * `pnpm test` 默认是全量；带位置参数时只运行匹配文件，无需等待全量锁。
 * `-t/--testNamePattern` 只过滤用例名，Vitest 仍需收集全部测试文件，
 * 因此不算缩小文件范围。
 */

const COMMANDS = new Set(['run', 'watch', 'dev', 'related', 'bench']);

// 这些选项后面的一个 token 是值，不能被误判为位置参数。
const OPTIONS_WITH_VALUES = new Set([
  '--root',
  '--dir',
  '--config',
  '--pool',
  '--environment',
  '--reporter',
  '--outputFile',
  '--testNamePattern',
  '-t',
  '--exclude',
  '--include',
  '--project',
  '--maxWorkers',
  '--minWorkers',
  '--shard',
  '--sequence.shuffle.files',
  '--coverage.provider',
  '--coverage.reporter',
  '--coverage.include',
  '--coverage.exclude',
  '--coverage.thresholds.lines',
  '--coverage.thresholds.branches',
  '--coverage.thresholds.functions',
  '--coverage.thresholds.statements',
]);

/** @param {string[]} args */
export function hasExplicitTestTargets(args) {
  let afterSeparator = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--') {
      afterSeparator = true;
      continue;
    }
    if (!afterSeparator && OPTIONS_WITH_VALUES.has(arg)) {
      index += 1;
      continue;
    }
    if (!afterSeparator && arg.startsWith('-')) continue;
    if (!afterSeparator && COMMANDS.has(arg)) continue;
    return true;
  }

  return false;
}

/**
 * pnpm 会把 `--` 原样追加到脚本参数中。Vitest 的位置过滤不需要这个分隔符，
 * 保留它反而可能让后续文件参数不生效，因此在 spawn 前移除。
 * @param {string[]} args
 */
export function normalizeVitestArgs(args) {
  return args.filter((arg) => arg !== '--');
}
