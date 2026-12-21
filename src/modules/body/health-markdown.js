/**
 * 极小的 Markdown 解析与渲染（零依赖，只支持「苹果健康快捷指令说明」用到的写法）
 *
 * 支持：# 标题、段落、> 引用、``` 围栏代码、有序/无序列表（可嵌套，列表项里可以有续写段落和代码块）、
 *       行内 `代码`、**粗体**、[文字](http 或 https 链接)
 * 不支持：表格、HTML、图片、斜体。写文档时请避免使用（health-guide.test.mjs 会检查）。
 * 每个段落写在同一行里；相邻的段落行会被直接拼起来（不加空格）。
 *
 * 解析结果是纯数据；渲染通过传入的 el(tag, attrs, ...children) 创建节点，所以既能用 ctx.ui.el 渲染真实 DOM，
 * 也能在 node:test 里用伪节点验证。所有文字都当作文本节点，不会被当成 HTML。
 */

const FENCE_RE = /^(\s*)(`{3,}|~{3,})\s*([\w-]*)\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
const QUOTE_RE = /^\s*>/;
const LINK_RE = /^\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/;

function indentOf(line) {
  const m = /^ */.exec(line);
  return m ? m[0].length : 0;
}

function isBlockStart(line) {
  return FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line) || QUOTE_RE.test(line) || LIST_RE.test(line);
}

/**
 * 解析行内写法：`代码`、**粗体**、[文字](链接)
 * @param {string} text
 * @returns {Array<{ t: 'text' | 'code', v: string } | { t: 'strong', children: any[] } | { t: 'link', href: string, children: any[] }>}
 */
export function parseInlineMarkdown(text) {
  const nodes = [];
  let buffer = '';
  const flush = () => {
    if (buffer) {
      nodes.push({ t: 'text', v: buffer });
      buffer = '';
    }
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i) {
        flush();
        nodes.push({ t: 'code', v: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    } else if (ch === '*' && text.startsWith('**', i)) {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        nodes.push({ t: 'strong', children: parseInlineMarkdown(text.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    } else if (ch === '[') {
      const m = LINK_RE.exec(text.slice(i));
      if (m) {
        flush();
        if (/^https?:\/\//i.test(m[2])) nodes.push({ t: 'link', href: m[2], children: parseInlineMarkdown(m[1]) });
        else nodes.push(...parseInlineMarkdown(m[1])); // 不是 http(s) 的链接只保留文字
        i += m[0].length;
        continue;
      }
    }
    buffer += ch;
    i += 1;
  }
  flush();
  return nodes;
}

function parseList(lines, start) {
  const first = LIST_RE.exec(lines[start]);
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const startNumber = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  let i = start;

  while (i < lines.length) {
    const m = LIST_RE.exec(lines[i]);
    if (!m || m[1].length !== baseIndent || /\d/.test(m[2]) !== ordered) break;
    const contentIndent = baseIndent + m[2].length + Math.min(m[3].length, 4);
    const itemLines = [m[4]];
    i += 1;

    while (i < lines.length) {
      const line = lines[i];
      if (line.trim() === '') {
        // 空行：后面仍是缩进内容就属于本列表项
        let k = i + 1;
        while (k < lines.length && lines[k].trim() === '') k += 1;
        if (k < lines.length && indentOf(lines[k]) >= contentIndent) {
          for (; i < k; i += 1) itemLines.push('');
          continue;
        }
        break;
      }
      if (indentOf(line) >= contentIndent) {
        itemLines.push(line.slice(contentIndent));
        i += 1;
        continue;
      }
      // 缩进不足但紧贴上一行：当作上一段的延续
      if (!isBlockStart(line) && itemLines[itemLines.length - 1].trim() !== '') {
        itemLines.push(line.trim());
        i += 1;
        continue;
      }
      break;
    }
    items.push({ blocks: parseBlocks(itemLines) });

    // 列表项之间允许空行；下一个非空行仍是同级同类列表项就继续
    let k = i;
    while (k < lines.length && lines[k].trim() === '') k += 1;
    const next = k < lines.length ? LIST_RE.exec(lines[k]) : null;
    if (next && next[1].length === baseIndent && /\d/.test(next[2]) === ordered) i = k;
    else break;
  }
  return { block: { type: 'list', ordered, start: startNumber, items }, next: i };
}

function parseBlocks(lines) {
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i += 1;
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const [, indent, marker, lang] = fence;
      const closeRe = new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`);
      const body = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        body.push(lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i].trimStart());
        i += 1;
      }
      i += 1; // 跳过结束围栏（缺失时到末尾为止）
      blocks.push({ type: 'code', lang: lang || '', text: body.join('\n') });
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, inline: parseInlineMarkdown(heading[2]) });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const inner = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        inner.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'quote', blocks: parseBlocks(inner) });
      continue;
    }

    if (LIST_RE.test(line)) {
      const { block, next } = parseList(lines, i);
      blocks.push(block);
      i = next;
      continue;
    }

    const paragraph = [line.trim()];
    i += 1;
    while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines[i])) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', inline: parseInlineMarkdown(paragraph.join('')) });
  }
  return blocks;
}

/**
 * 解析 Markdown 文本为块数据。
 * @param {string} text
 */
export function parseMarkdown(text) {
  const lines = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\t+/, (tabs) => '    '.repeat(tabs.length)));
  return parseBlocks(lines);
}

/** 收集文档里所有围栏代码块（含列表、引用里的），供测试与「复制示例」使用 */
export function extractCodeBlocks(blocks, out = []) {
  for (const block of blocks) {
    if (block.type === 'code') out.push({ lang: block.lang, text: block.text });
    else if (block.type === 'quote') extractCodeBlocks(block.blocks, out);
    else if (block.type === 'list') block.items.forEach((item) => extractCodeBlocks(item.blocks, out));
  }
  return out;
}

/**
 * 把块数据渲染为节点数组。
 * @param {ReturnType<typeof parseMarkdown>} blocks
 * @param {(tag: string, attrs?: object | null, ...children: any[]) => any} el
 * @param {{ onCopy?: (text: string) => void }} [opts] 提供 onCopy 后，health-sample 代码块下会出现「复制示例」按钮
 */
export function renderMarkdown(blocks, el, opts = {}) {
  const inline = (nodes) =>
    nodes.map((node) => {
      if (node.t === 'code') return el('code', { className: 'body-guide-inline-code' }, node.v);
      if (node.t === 'strong') return el('strong', null, inline(node.children));
      if (node.t === 'link') {
        return el('a', { href: node.href, target: '_blank', rel: 'noopener noreferrer', 'data-press': '0.97' }, inline(node.children));
      }
      return node.v;
    });

  const render = (block) => {
    switch (block.type) {
      case 'heading':
        return el(`h${Math.min(block.level + 1, 6)}`, { className: `body-guide-h${block.level}` }, inline(block.inline));
      case 'paragraph':
        return el('p', { className: 'body-guide-p' }, inline(block.inline));
      case 'quote':
        return el('blockquote', { className: 'body-guide-quote' }, block.blocks.map(render));
      case 'list':
        return el(
          block.ordered ? 'ol' : 'ul',
          { className: 'body-guide-list', start: block.ordered && block.start !== 1 ? block.start : undefined },
          block.items.map((item) => el('li', null, item.blocks.map(render)))
        );
      case 'code': {
        const pre = el('pre', { className: 'body-guide-code', tabindex: '0' }, el('code', null, block.text));
        if (block.lang !== 'health-sample' || typeof opts.onCopy !== 'function') return pre;
        return el(
          'div',
          { className: 'body-guide-sample' },
          pre,
          el(
            'button',
            { type: 'button', className: 'gd-btn gd-btn-secondary body-guide-copy', 'data-press': '0.96', onClick: () => opts.onCopy(block.text) },
            '复制示例'
          )
        );
      }
      case 'hr':
        return el('hr', { className: 'body-guide-hr' });
      default:
        return null;
    }
  };

  return blocks.map(render);
}
