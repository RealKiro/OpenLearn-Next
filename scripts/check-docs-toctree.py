#!/usr/bin/env python3
"""检查 docs/ 下每个文档要么挂进某张 toctree，要么被 conf.py 的 exclude_patterns 覆盖。

复刻 Sphinx 严格构建（scripts/build-docs.sh 的 -W）中最常漂移的两类告警：
  * toc.not_included —— 文档未被任何 toctree 引用；
  * toc.excluded     —— toctree 引用了被 exclude_patterns 排除的文档。

存在的原因：Gitee Go 云端托管 runner 的 Python 最高 3.9，装不了 docs/requirements.txt
的 sphinx>=9，完整构建只能在本地与 RTD 跑；本脚本用标准库做轻量替代，供流水线门禁
（.workflow/*.yml）与本地快速自检。退出码 0 = 无漂移，1 = 有漂移。
"""

import ast
import fnmatch
import posixpath
import re
import sys
from pathlib import Path

DOCS = Path(__file__).resolve().parent.parent / 'docs'
SOURCE_SUFFIXES = ('.md', '.rst')
SKIPPED_PREFIXES = ('_build/', '_templates/', '_static/')
DEFAULT_ROOT_DOC = 'index'

# ```{toctree} ... ```（MyST colon fence；fence 标记长度 3 个及以上反引号）
TOCTREE_BLOCK_RE = re.compile(r'^```+\{toctree\}[^\n]*\n(.*?)^```+[^\n]*$', re.S | re.M)
# 「标题 <docname>」形式中的 docname
ANGLE_ENTRY_RE = re.compile(r'<([^<>]+)>')


def load_conf_assignment(conf_path: Path, names: (str, str)) -> dict:
    """用 ast 从 conf.py 提取标量列表/字符串赋值，避免导入 conf（它依赖 sphinx）。"""
    values = {}
    tree = ast.parse(conf_path.read_text(encoding='utf-8'), filename=str(conf_path))
    for node in ast.walk(tree):
        targets = ()
        value = None
        if isinstance(node, ast.Assign):
            targets, value = node.targets, node.value
        elif isinstance(node, ast.AnnAssign) and node.value is not None:
            targets, value = (node.target,), node.value
        for target in targets:
            if isinstance(target, ast.Name) and target.id in names:
                try:
                    values[target.id] = ast.literal_eval(value)
                except (ValueError, SyntaxError, MemoryError):
                    pass
    return values


def is_excluded(rel_posix: str, patterns: [str]) -> bool:
    """Sphinx exclude_patterns 语义：匹配路径本身，或匹配其任一父目录（整目录排除）。"""
    if not patterns:
        return False
    parts = rel_posix.split('/')
    prefixes = ('/'.join(parts[:i]) for i in range(1, len(parts) + 1))
    return any(fnmatch.fnmatch(prefix, pattern) for prefix in prefixes for pattern in patterns)


def collect_source_docs(patterns):
    docs = []
    for path in sorted(DOCS.rglob('*')):
        if path.suffix not in SOURCE_SUFFIXES:
            continue
        rel = path.relative_to(DOCS).as_posix()
        if rel.startswith(SKIPPED_PREFIXES):
            continue
        if is_excluded(rel, patterns):
            continue
        docs.append(rel[:-len(path.suffix)])
    return docs


def collect_toctree_entries():
    """收集全部 toctree 条目，返回 [(来源文档, 条目)]；条目含标题写法时取 <docname>。"""
    entries = []
    for path in sorted(DOCS.rglob('*.md')):
        rel = path.relative_to(DOCS).as_posix()
        if rel.startswith(SKIPPED_PREFIXES):
            continue
        text = path.read_text(encoding='utf-8')
        for block in TOCTREE_BLOCK_RE.findall(text):
            for line in block.splitlines():
                line = line.strip()
                if not line or line.startswith((':', '#')):
                    continue
                angle = ANGLE_ENTRY_RE.search(line)
                entries.append((rel, (angle.group(1) if angle else line).strip()))
    return entries


def resolve_entry(source_doc: str, entry: str):
    """toctree 条目相对当前文档目录解析，落空再试相对 docs/ 根；返回归一 docname。"""
    entry = entry.strip().strip('/')
    for suffix in SOURCE_SUFFIXES:
        if entry.endswith(suffix):
            entry = entry[: -len(suffix)]
    candidates = (posixpath.normpath(posixpath.join(posixpath.dirname(source_doc), entry)), entry)
    return next(iter(dict.fromkeys(candidates)))


def main() -> int:
    conf_values = load_conf_assignment(DOCS / 'conf.py', ('exclude_patterns', 'root_doc', 'master_doc'))
    patterns = list(conf_values.get('exclude_patterns') or [])
    root_doc = conf_values.get('root_doc') or conf_values.get('master_doc') or DEFAULT_ROOT_DOC

    docs = collect_source_docs(patterns)
    doc_set = set(docs)
    problems = []
    referenced = {root_doc}

    for source_doc, entry in collect_toctree_entries():
        docname = resolve_entry(source_doc, entry)
        if any(ch in docname for ch in '*?['):
            # glob 条目：命中任一现存文档即计入引用
            referenced.update(doc for doc in docs if fnmatch.fnmatch(doc, docname))
            continue
        for suffix in SOURCE_SUFFIXES:
            if is_excluded(docname + suffix, patterns):
                problems.append(f'toc.excluded: {source_doc} 的 toctree 引用了被 exclude_patterns 排除的文档 {docname}')
                break
        else:
            if docname in doc_set:
                referenced.add(docname)
            else:
                problems.append(f'toc.broken: {source_doc} 的 toctree 引用了不存在的文档 {docname}')

    for doc in sorted(doc_set - referenced):
        problems.append(f'toc.not_included: {doc} 未被任何 toctree 引用')

    if problems:
        print(f'文档 toctree 漂移 {len(problems)} 处：')
        for problem in problems:
            print(f'  {problem}')
        print('修复指引：挂树（加进 docs/index.md 或对应 toctree）或排除（conf.py 的 exclude_patterns）。')
        return 1
    print(f'toctree 覆盖检查通过：{len(docs)} 份文档、{len(referenced)} 份被引用，0 处漂移。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
