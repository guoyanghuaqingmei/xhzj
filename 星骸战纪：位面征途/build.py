"""
build.py — 把整个游戏打包成单文件 index.html（双击可玩，无需服务器）

策略（IIFE + 全局命名空间）：
1. 拓扑排序所有 JS 模块（路径相对于当前模块文件解析）
2. 每个模块用 IIFE 包裹，避免变量名冲突
3. import { a, b as c } from './path' → const { a, b: c } = window.__bundle['规范路径'];
4. export 的符号通过 window.__bundle['规范路径'] = { a, b, ... } 暴露
5. JSON 数据内联为 window.__INITIAL_DATA__，configLoader 优先从中读取
6. 内联 CSS，输出单文件 index.html
"""
import os
import re
import json
from pathlib import Path

ROOT = Path(__file__).parent.resolve()
SRC_DIR = ROOT / 'src'
OUT_HTML = ROOT / 'index.html'

DATA_FILES = {
    'config':  ROOT / 'config.json',
    'tanks':   ROOT / 'data' / 'tanks.json',
    'enemies': ROOT / 'data' / 'enemies.json',
    'buffs':    ROOT / 'data' / 'buffs.json',
    'stages':  ROOT / 'data' / 'stages.json',
}

def norm_key(file_path):
    """模块的规范 key：相对项目根的 posix 路径，如 src/core/configLoader.js"""
    return file_path.resolve().relative_to(ROOT).as_posix()

def resolve_module(from_file, import_path):
    """相对于 from_file 解析 import_path，返回绝对 Path"""
    clean = re.sub(r'\?v=[\w]+', '', import_path)
    return (from_file.parent / clean).resolve()

# 匹配各种 import 形式
IMPORT_RE = re.compile(
    r"""^(?P<indent>[ \t]*)import\s+(?:(?P<default>[A-Za-z_$][\w$]*)(?:\s*,\s*)?)?(?P<named>\{[^}]*\})?(?:\s*\*\s*as\s+(?P<ns>[A-Za-z_$][\w$]*))?\s*from\s*['"](?P<path>[^'"]+)['"]\s*;?\s*$""",
    re.MULTILINE
)
# 副作用 import: import './path';
SIDE_IMPORT_RE = re.compile(
    r"""^[ \t]*import\s+['"]([^'"]+)['"]\s*;?\s*$""",
    re.MULTILINE
)

def parse_imports(content):
    """返回 [(full_match, default, named, ns, path), ...]"""
    result = []
    for m in IMPORT_RE.finditer(content):
        result.append({
            'full': m.group(0),
            'default': m.group('default'),
            'named': m.group('named'),
            'ns': m.group('ns'),
            'path': m.group('path'),
        })
    for m in SIDE_IMPORT_RE.finditer(content):
        # 排除已被 IMPORT_RE 匹配的
        if not any(m.group(0) == r['full'] for r in result):
            result.append({
                'full': m.group(0),
                'default': None, 'named': None, 'ns': None,
                'path': m.group(1), 'side_effect': True,
            })
    return result

def transform_named(named_str):
    """{ a, b as c } → 解构语法 { a, b: c }"""
    if not named_str:
        return None
    # 去掉花括号
    inner = named_str.strip()[1:-1].strip()
    parts = []
    for item in inner.split(','):
        item = item.strip()
        if not item:
            continue
        if ' as ' in item:
            orig, alias = item.split(' as ')
            parts.append(f'{orig.strip()}: {alias.strip()}')
        else:
            parts.append(item)
    return '{ ' + ', '.join(parts) + ' }'

# export 模式
EXPORT_FUNC_RE = re.compile(r'^[ \t]*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)', re.MULTILINE)
EXPORT_CONST_RE = re.compile(r'^[ \t]*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)', re.MULTILINE)
EXPORT_CLASS_RE = re.compile(r'^[ \t]*export\s+class\s+([A-Za-z_$][\w$]*)', re.MULTILINE)
EXPORT_LIST_RE = re.compile(r'^[ \t]*export\s*\{([^}]*)\}\s*;?\s*$', re.MULTILINE)
EXPORT_DEFAULT_RE = re.compile(r'^[ \t]*export\s+default\s+', re.MULTILINE)

def collect_exports(content):
    """收集所有 export 的符号名"""
    names = []
    for m in EXPORT_FUNC_RE.finditer(content):
        names.append(m.group(1))
    for m in EXPORT_CONST_RE.finditer(content):
        names.append(m.group(1))
    for m in EXPORT_CLASS_RE.finditer(content):
        names.append(m.group(1))
    for m in EXPORT_LIST_RE.finditer(content):
        for item in m.group(1).split(','):
            item = item.strip()
            if ' as ' in item:
                orig, alias = item.split(' as ')
                names.append(alias.strip())
            elif item:
                names.append(item)
    return names

def process_module(content, self_key):
    """处理单个模块：转换 import/export，用 IIFE 包裹"""
    # 1. 转换 import 语句
    for imp in parse_imports(content):
        full = imp['full']
        path = imp['path']
        # 解析目标模块的规范 key
        # 注意：这里我们不知道 from_file，需要在调用时传入
        # 先标记，后面统一替换
        pass

    # 由于需要在替换时知道 from_file，这里用一个两阶段方案
    return content

def build_module(file_path, content, all_modules_map):
    """
    处理单个模块：
    - import → const ... = window.__bundle[...]
    - export → 收集并通过 IIFE 末尾挂到 window.__bundle
    - 用 IIFE 包裹
    """
    self_key = norm_key(file_path)
    exports = collect_exports(content)

    # 转换 import
    def replace_import(m):
        default = m.group('default')
        named = m.group('named')
        ns = m.group('ns')
        path = m.group('path')
        indent = m.group('indent') or ''
        # 解析目标模块 key
        clean = re.sub(r'\?v=[\w]+', '', path)
        target = (file_path.parent / clean).resolve()
        target_key = norm_key(target) if target.exists() else clean

        lines = []
        if ns:
            lines.append(f'const {ns} = window.__bundle[{json.dumps(target_key)}];')
        if named:
            destructure = transform_named(named)
            lines.append(f'const {destructure} = (window.__bundle[{json.dumps(target_key)}] || {{}});')
        if default:
            lines.append(f'const {default} = (window.__bundle[{json.dumps(target_key)}] || {{}}).default;')
        if not lines:
            # 副作用 import：执行 IIFE 已在加载时跑过，无需操作
            return ''
        return '\n'.join(indent + l for l in lines)

    content = IMPORT_RE.sub(replace_import, content)
    content = SIDE_IMPORT_RE.sub('', content)

    # 去掉 export 关键字（保留声明）
    content = EXPORT_DEFAULT_RE.sub('const __default_export = ', content)
    content = EXPORT_FUNC_RE.sub(lambda m: m.group(0).replace('export ', '').replace('export\t', ''), content)
    content = re.sub(r'^[ \t]*export\s+(function\s+)', r'\1', content, flags=re.MULTILINE)
    content = re.sub(r'^[ \t]*export\s+(async\s+function\s+)', r'\1', content, flags=re.MULTILINE)
    content = re.sub(r'^[ \t]*export\s+(const\s+|let\s+|var\s+)', r'\1', content, flags=re.MULTILINE)
    content = re.sub(r'^[ \t]*export\s+(class\s+)', r'\1', content, flags=re.MULTILINE)
    # 移除 export { ... }; 行
    content = EXPORT_LIST_RE.sub('', content)

    # 如果有 default export，加入 exports
    if '__default_export' in content or 'export default' in content:
        if '__default_export' not in exports:
            exports.append('default: __default_export')

    # 构造 export 赋值
    if exports:
        export_items = []
        for name in exports:
            if name.startswith('default:'):
                export_items.append(name)
            else:
                export_items.append(f'{name}: {name}')
        export_str = 'window.__bundle[' + json.dumps(self_key) + '] = { ' + ', '.join(export_items) + ' };'
    else:
        export_str = 'window.__bundle[' + json.dumps(self_key) + '] = {};'

    # 用 IIFE 包裹
    wrapped = f'''// ============ {self_key} ============
(function() {{
{content}

{export_str}
}})();'''
    return wrapped

def topo_sort(entry_file):
    visited = set()
    result = []
    visiting = set()

    def visit(file_path):
        file_path = file_path.resolve()
        key = str(file_path)
        if key in visited:
            return
        if key in visiting:
            print(f'  ⚠️ 循环依赖: {file_path.name}')
            return
        visiting.add(key)
        content = file_path.read_text(encoding='utf-8')
        for imp in parse_imports(content):
            target = resolve_module(file_path, imp['path'])
            if target.exists():
                visit(target)
            else:
                print(f'  ⚠️ 未找到: {imp["path"]} (from {file_path.name})')
        visiting.discard(key)
        visited.add(key)
        result.append((file_path, content))

    visit(entry_file)
    return result

def build_inline_data():
    parts = ['window.__INITIAL_DATA__ = window.__INITIAL_DATA__ || {};']
    for key, path in DATA_FILES.items():
        if path.exists():
            data = json.loads(path.read_text(encoding='utf-8-sig'))
            json_str = json.dumps(data, ensure_ascii=False)
            parts.append(f'window.__INITIAL_DATA__[{json.dumps(key)}] = {json_str};')
            print(f'  ✅ {key}: {path.name} ({len(json_str)} chars)')
        else:
            print(f'  ⚠️ 缺失: {path}')
    return '\n'.join(parts)

def patch_config_loader(content):
    """修改 configLoader，让 fetch 优先从 window.__INITIAL_DATA__ 读取"""
    old1 = """  LOADING = (async () => {
    try {
      const res = await fetch('./config.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      CACHED = merge(FALLBACK, json);
    } catch (err) {
      console.warn('[configLoader] 读取 config.json 失败，使用内嵌默认值：', err);
      CACHED = JSON.parse(JSON.stringify(FALLBACK));
    }"""
    new1 = """  LOADING = (async () => {
    try {
      if (window.__INITIAL_DATA__ && window.__INITIAL_DATA__.config) {
        CACHED = merge(FALLBACK, window.__INITIAL_DATA__.config);
      } else {
        const res = await fetch('./config.json', { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        CACHED = merge(FALLBACK, json);
      }
    } catch (err) {
      console.warn('[configLoader] 读取 config.json 失败，使用内嵌默认值：', err);
      CACHED = JSON.parse(JSON.stringify(FALLBACK));
    }"""
    content = content.replace(old1, new1)

    old2 = """  DATA_LOADING = (async () => {
    const [tanks, enemies, buffs, stages] = await Promise.all(["""
    new2 = """  DATA_LOADING = (async () => {
    if (window.__INITIAL_DATA__ && window.__INITIAL_DATA__.tanks) {
      DATA_CACHE = {
        tanks:    window.__INITIAL_DATA__.tanks,
        enemies:  window.__INITIAL_DATA__.enemies,
        buffs:    window.__INITIAL_DATA__.buffs,
        stages:   window.__INITIAL_DATA__.stages,
      };
      return DATA_CACHE;
    }
    const [tanks, enemies, buffs, stages] = await Promise.all(["""
    content = content.replace(old2, new2)
    return content

def build_bundle():
    print('=' * 60)
    print('📦 打包《星骸战纪：位面征途》为单文件 index.html')
    print('=' * 60)

    print('\n[1/5] 解析模块依赖...')
    entry = SRC_DIR / 'main.js'
    modules = topo_sort(entry)
    print(f'  ✅ 共 {len(modules)} 个模块')

    # 构建模块映射（规范 key -> Path）
    all_modules_map = {norm_key(fp): fp for fp, _ in modules}

    print('\n[2/5] 处理模块代码（IIFE 隔离）...')
    bundled_parts = ['window.__bundle = window.__bundle || {};']
    for i, (file_path, content) in enumerate(modules):
        name = norm_key(file_path)
        # configLoader 补丁
        if 'configLoader.js' in name:
            content = patch_config_loader(content)
        wrapped = build_module(file_path, content, all_modules_map)
        bundled_parts.append(wrapped)
        if i < 3 or 'configLoader' in name or 'main.js' in name or i == len(modules)-1:
            print(f'  ✅ [{i+1}/{len(modules)}] {name}')
    bundled_js = '\n\n'.join(bundled_parts)
    print(f'  ✅ 拼接完成 ({len(bundled_js)} chars)')

    print('\n[3/5] 内联 JSON 数据...')
    inline_data_js = build_inline_data()

    print('\n[4/5] 内联 CSS...')
    css_path = SRC_DIR / 'styles' / 'main-menu.css'
    css_content = css_path.read_text(encoding='utf-8') if css_path.exists() else ''
    print(f'  ✅ main-menu.css ({len(css_content)} chars)')

    print('\n[5/5] 组装 HTML...')
    html = f'''<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>星骸战纪：位面征途</title>
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    html, body {{
      width: 100%; height: 100%;
      background: #000;
      color: #fff;
      font-family: "PingFang SC", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif;
      overflow: hidden;
      user-select: none;
    }}
    #game-root {{
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: radial-gradient(ellipse at center, #0a0d2a 0%, #03030a 70%, #000 100%);
    }}
    #game-canvas {{
      display: block;
      width: 100%;
      height: 100%;
      touch-action: manipulation;
      cursor: pointer;
    }}
    #game-root.loading::after {{
      content: "加载中…";
      position: absolute;
      bottom: 24px;
      right: 32px;
      font-size: 14px;
      color: rgba(255,214,107,0.8);
      letter-spacing: 2px;
    }}
{css_content}
  </style>
</head>
<body>
  <div id="game-root" class="loading">
    <canvas id="game-canvas" width="1280" height="720" aria-label="星骸战纪：位面征途"></canvas>
  </div>
  <script>
// ============ 内联 JSON 数据（支持 file:// 协议双击打开）============
{inline_data_js}

// ============ 所有 JS 模块（IIFE 隔离 + 全局命名空间传递 export）============
{bundled_js}
  </script>
</body>
</html>'''

    OUT_HTML.write_text(html, encoding='utf-8')
    size_kb = len(html.encode('utf-8')) / 1024
    print(f'\n{"=" * 60}')
    print(f'✅ 打包完成！')
    print(f'   输出: {OUT_HTML}')
    print(f'   大小: {size_kb:.1f} KB')
    print(f'   模块数: {len(modules)}')
    print(f'{"=" * 60}')
    print(f'\n🎮 双击 index.html 即可开始游戏，无需服务器！')

if __name__ == '__main__':
    if OUT_HTML.exists():
        content = OUT_HTML.read_text(encoding='utf-8')
        if 'gallery-grid' in content or '移动优先' in content:
            backup = ROOT / 'mobile-landing.html'
            if not backup.exists():
                OUT_HTML.rename(backup)
                print(f'📎 已备份原宣传页到 {backup.name}')
    build_bundle()
