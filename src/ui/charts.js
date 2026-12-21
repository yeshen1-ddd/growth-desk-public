/**
 * 纯 SVG 轻量图表组件（无依赖，自适应宽度，原生支持深色模式与目标线/目标区间色带）
 * 提供：lineChart(el, points, opts)、barChart(el, bars, opts)、ring(el, value, max, opts)
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      node.setAttribute(k, String(v));
    }
  }
  return node;
}

function statusColor(status, fallback = 'var(--color-primary)') {
  if (status === 'low') return 'var(--color-warning)';
  if (status === 'ok') return 'var(--color-success)';
  if (status === 'high') return 'var(--color-info)';
  if (status === 'danger') return 'var(--color-danger)';
  return fallback;
}

function normalizeTargetBand(opts) {
  if (!opts) return null;
  if (Array.isArray(opts.targetRange) && opts.targetRange.length === 2) {
    return { min: Number(opts.targetRange[0]), max: Number(opts.targetRange[1]), label: opts.targetLabel };
  }
  if (opts.targetBand && typeof opts.targetBand === 'object') {
    return {
      min: Number(opts.targetBand.min),
      max: Number(opts.targetBand.max),
      label: opts.targetBand.label,
    };
  }
  return null;
}

/** 坐标轴文字字号：常规图表 11，高度小于 110 的迷你图保持 10，避免挤压绘图区 */
function axisFontSize(height) {
  return height < 110 ? 10 : 11;
}

function renderEmptyChart(container, text = '暂无图表数据') {
  container.replaceChildren();
  const box = document.createElement('div');
  box.className = 'gd-empty is-compact';
  const span = document.createElement('p');
  span.className = 'gd-empty-desc';
  span.textContent = text;
  box.appendChild(span);
  container.appendChild(box);
}

/**
 * SVG 折线图（支持叠加辅助均线 secondaryPoints、水平目标线 targetValue、目标区间色带 targetBand）
 * @param {HTMLElement} container
 * @param {Array<{ label?: string, x?: string, value: number | null, y?: number }>} points
 * @param {{
 *   width?: number,
 *   height?: number,
 *   color?: string,
 *   unit?: string,
 *   showDots?: boolean,
 *   targetValue?: number,
 *   targetLabel?: string,
 *   targetBand?: { min: number, max: number, label?: string },
 *   targetRange?: [number, number],
 *   secondaryPoints?: Array<{ value: number | null, y?: number }>,
 *   secondaryColor?: string,
 *   emptyText?: string,
 *   compact?: boolean,   // 迷你趋势线：不画坐标轴文字与网格，只保留折线与末点（适合卡片内小图）
 * }} [opts]
 */
export function lineChart(container, points = [], opts = {}) {
  const validItems = (points || []).map((p, idx) => ({
    idx,
    label: p?.label ?? p?.x ?? '',
    val: typeof p?.value === 'number' ? p.value : typeof p?.y === 'number' ? p.y : null,
  }));

  const numericVals = validItems.filter((p) => Number.isFinite(p.val)).map((p) => p.val);
  if (numericVals.length === 0) {
    renderEmptyChart(container, opts.emptyText || '暂无趋势记录');
    return;
  }

  const width = opts.width || 340;
  const height = opts.height || 180;
  const compact = opts.compact === true;
  const pad = compact ? { top: 6, right: 6, bottom: 6, left: 6 } : { top: 18, right: 16, bottom: 28, left: 38 };
  const axisFont = axisFontSize(height);
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const band = normalizeTargetBand(opts);
  const allVals = [...numericVals];
  if (Number.isFinite(opts.targetValue)) allVals.push(opts.targetValue);
  if (band && Number.isFinite(band.min) && Number.isFinite(band.max)) {
    allVals.push(band.min, band.max);
  }
  if (Array.isArray(opts.secondaryPoints)) {
    for (const sp of opts.secondaryPoints) {
      const sv = typeof sp?.value === 'number' ? sp.value : sp?.y;
      if (Number.isFinite(sv)) allVals.push(sv);
    }
  }

  let minV = Math.min(...allVals);
  let maxV = Math.max(...allVals);
  if (minV === maxV) {
    minV -= 1;
    maxV += 1;
  } else {
    const margin = (maxV - minV) * 0.12;
    minV -= margin;
    maxV += margin;
  }

  const totalCount = Math.max(1, validItems.length);
  const xAt = (i) =>
    totalCount === 1 ? pad.left + plotW / 2 : pad.left + (i / (totalCount - 1)) * plotW;
  const yAt = (v) => pad.top + plotH - ((v - minV) / (maxV - minV)) * plotH;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'gd-chart-svg',
    role: 'img',
    'aria-label': opts.ariaLabel || '趋势折线图',
  });

  // 背景水平参考网格与 Y 轴刻度（3 条；迷你模式不画）
  for (let i = 0; i <= 2 && !compact; i++) {
    const ratio = i / 2;
    const v = maxV - ratio * (maxV - minV);
    const y = pad.top + ratio * plotH;
    svg.appendChild(
      svgEl('line', {
        x1: pad.left,
        y1: y.toFixed(1),
        x2: width - pad.right,
        y2: y.toFixed(1),
        stroke: 'var(--chart-grid)',
        'stroke-width': 1,
      })
    );
    const lbl = svgEl('text', {
      x: pad.left - 6,
      y: (y + 4).toFixed(1),
      'text-anchor': 'end',
      fill: 'var(--text-muted)',
      'font-size': axisFont,
    });
    lbl.textContent = Number.isInteger(v) ? String(v) : v.toFixed(1);
    svg.appendChild(lbl);
  }

  // 目标区间色带
  if (band && Number.isFinite(band.min) && Number.isFinite(band.max)) {
    const yTop = yAt(Math.max(band.min, band.max));
    const yBottom = yAt(Math.min(band.min, band.max));
    svg.appendChild(
      svgEl('rect', {
        x: pad.left,
        y: yTop.toFixed(1),
        width: plotW,
        height: Math.max(2, yBottom - yTop).toFixed(1),
        fill: 'var(--chart-band)',
        rx: 3,
      })
    );
  }

  // 单条水平目标线
  if (Number.isFinite(opts.targetValue)) {
    const ty = yAt(opts.targetValue);
    svg.appendChild(
      svgEl('line', {
        x1: pad.left,
        y1: ty.toFixed(1),
        x2: width - pad.right,
        y2: ty.toFixed(1),
        stroke: 'var(--color-success)',
        'stroke-width': 1.5,
        'stroke-dasharray': '4 3',
      })
    );
    if (opts.targetLabel) {
      const tText = svgEl('text', {
        x: width - pad.right - 2,
        y: (ty - 4).toFixed(1),
        'text-anchor': 'end',
        fill: 'var(--color-success)',
        'font-size': axisFont,
      });
      tText.textContent = opts.targetLabel;
      svg.appendChild(tText);
    }
  }

  // 叠加辅助线（例如 7 日移动均线）
  if (Array.isArray(opts.secondaryPoints) && opts.secondaryPoints.length > 0) {
    const secCoords = opts.secondaryPoints
      .map((sp, i) => {
        const sv = typeof sp?.value === 'number' ? sp.value : sp?.y;
        return Number.isFinite(sv) ? `${xAt(i).toFixed(1)},${yAt(sv).toFixed(1)}` : null;
      })
      .filter(Boolean);
    if (secCoords.length >= 2) {
      svg.appendChild(
        svgEl('polyline', {
          points: secCoords.join(' '),
          fill: 'none',
          stroke: opts.secondaryColor || 'var(--color-warning)',
          'stroke-width': 1.8,
          'stroke-dasharray': '4 3',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );
    }
  }

  // 主折线
  const mainColor = opts.color || 'var(--color-primary)';
  const mainCoords = validItems
    .filter((p) => Number.isFinite(p.val))
    .map((p) => `${xAt(p.idx).toFixed(1)},${yAt(p.val).toFixed(1)}`);

  if (mainCoords.length >= 2) {
    svg.appendChild(
      svgEl('polyline', {
        points: mainCoords.join(' '),
        fill: 'none',
        stroke: mainColor,
        'stroke-width': 2.4,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      })
    );
  }

  if (opts.showDots !== false) {
    const lastIdx = validItems.reduce((acc, p) => (Number.isFinite(p.val) ? p.idx : acc), -1);
    for (const p of validItems) {
      if (!Number.isFinite(p.val)) continue;
      if (compact && p.idx !== lastIdx) continue; // 迷你模式只标最后一个点
      svg.appendChild(
        svgEl('circle', {
          cx: xAt(p.idx).toFixed(1),
          cy: yAt(p.val).toFixed(1),
          r: validItems.length > 20 ? 2.4 : 3.5,
          fill: 'var(--bg-surface)',
          stroke: mainColor,
          'stroke-width': 2,
        })
      );
    }
  }

  // X 轴首中尾日期标签（防止拥挤；迷你模式不画）
  const labelIndices = compact
    ? []
    : validItems.length <= 7
      ? validItems.map((_, i) => i)
      : [0, Math.floor((validItems.length - 1) / 2), validItems.length - 1];

  for (const idx of labelIndices) {
    const lblText = validItems[idx]?.label;
    if (!lblText) continue;
    const anchor = idx === 0 ? 'start' : idx === validItems.length - 1 ? 'end' : 'middle';
    const t = svgEl('text', {
      x: xAt(idx).toFixed(1),
      y: height - 8,
      'text-anchor': anchor,
      fill: 'var(--text-muted)',
      'font-size': axisFont,
    });
    t.textContent = lblText;
    svg.appendChild(t);
  }

  container.replaceChildren();
  const wrap = document.createElement('div');
  wrap.className = 'gd-chart-wrap';
  wrap.appendChild(svg);
  container.appendChild(wrap);
}

/**
 * SVG 柱状图（支持目标线 targetValue、目标区间色带 targetBand 与点击单根柱子回调 onBarClick）
 * @param {HTMLElement} container
 * @param {Array<{ label: string, value: number, status?: 'low'|'ok'|'high', color?: string }>} bars
 * @param {{
 *   width?: number,
 *   height?: number,
 *   targetValue?: number,
 *   targetBand?: { min: number, max: number, label?: string },
 *   targetRange?: [number, number],
 *   onBarClick?: (bar: any, index: number) => void,
 *   emptyText?: string,
 * }} [opts]
 */
export function barChart(container, bars = [], opts = {}) {
  if (!Array.isArray(bars) || bars.length === 0) {
    renderEmptyChart(container, opts.emptyText || '暂无柱状图数据');
    return;
  }

  const interactive = typeof opts.onBarClick === 'function';
  const pad = { top: 18, right: 14, bottom: 28, left: 36 };
  const width = Math.max(opts.width || 340, interactive ? pad.left + pad.right + 44 * bars.length : 0);
  const height = opts.height || 180;
  const axisFont = axisFontSize(height);
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const band = normalizeTargetBand(opts);
  const vals = bars.map((b) => Math.max(0, Number(b?.value) || 0));
  let maxV = Math.max(1, ...vals);
  if (Number.isFinite(opts.targetValue)) maxV = Math.max(maxV, opts.targetValue * 1.1);
  if (band && Number.isFinite(band.max)) maxV = Math.max(maxV, band.max * 1.12);

  const yAt = (v) => pad.top + plotH - (Math.max(0, v) / maxV) * plotH;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'gd-chart-svg',
    role: interactive ? 'group' : 'img',
    'aria-label': opts.ariaLabel || '统计柱状图',
  });
  // 可点柱形较密时只滚动图表，不把整页撑宽或把热区缩小。
  if (interactive) svg.style.minWidth = width + 'px';

  // 水平网格线
  for (let i = 0; i <= 2; i++) {
    const ratio = i / 2;
    const v = maxV * (1 - ratio);
    const y = pad.top + ratio * plotH;
    svg.appendChild(
      svgEl('line', {
        x1: pad.left,
        y1: y.toFixed(1),
        x2: width - pad.right,
        y2: y.toFixed(1),
        stroke: 'var(--chart-grid)',
        'stroke-width': 1,
      })
    );
    const lbl = svgEl('text', {
      x: pad.left - 6,
      y: (y + 4).toFixed(1),
      'text-anchor': 'end',
      fill: 'var(--text-muted)',
      'font-size': axisFont,
    });
    lbl.textContent = String(Math.round(v));
    svg.appendChild(lbl);
  }

  // 目标区间色带（如蛋白质每日目标下限~上限）
  if (band && Number.isFinite(band.min) && Number.isFinite(band.max)) {
    const yTop = yAt(Math.max(band.min, band.max));
    const yBottom = yAt(Math.min(band.min, band.max));
    svg.appendChild(
      svgEl('rect', {
        x: pad.left,
        y: yTop.toFixed(1),
        width: plotW,
        height: Math.max(2, yBottom - yTop).toFixed(1),
        fill: 'var(--chart-band)',
        rx: 3,
      })
    );
    svg.appendChild(
      svgEl('line', {
        x1: pad.left,
        y1: yTop.toFixed(1),
        x2: width - pad.right,
        y2: yTop.toFixed(1),
        stroke: 'var(--color-success)',
        'stroke-width': 1,
        'stroke-dasharray': '3 3',
      })
    );
    svg.appendChild(
      svgEl('line', {
        x1: pad.left,
        y1: yBottom.toFixed(1),
        x2: width - pad.right,
        y2: yBottom.toFixed(1),
        stroke: 'var(--color-success)',
        'stroke-width': 1,
        'stroke-dasharray': '3 3',
      })
    );
  } else if (Number.isFinite(opts.targetValue)) {
    const ty = yAt(opts.targetValue);
    svg.appendChild(
      svgEl('line', {
        x1: pad.left,
        y1: ty.toFixed(1),
        x2: width - pad.right,
        y2: ty.toFixed(1),
        stroke: 'var(--color-success)',
        'stroke-width': 1.5,
        'stroke-dasharray': '4 3',
      })
    );
  }

  const slotW = plotW / bars.length;
  const barW = Math.min(28, Math.max(5, slotW * 0.62));
  const labelStep = bars.length <= 8 ? 1 : Math.ceil(bars.length / 6);

  bars.forEach((bar, idx) => {
    const val = Math.max(0, Number(bar?.value) || 0);
    const cx = pad.left + slotW * (idx + 0.5);
    const bx = cx - barW / 2;
    const by = yAt(val);
    const bh = Math.max(val > 0 ? 3 : 1, pad.top + plotH - by);

    let autoStatus = bar?.status;
    if (!autoStatus && band && Number.isFinite(band.min) && Number.isFinite(band.max) && val > 0) {
      if (val < band.min) autoStatus = 'low';
      else if (val <= band.max) autoStatus = 'ok';
      else autoStatus = 'high';
    }

    const fill = bar?.color || statusColor(autoStatus, 'var(--color-primary)');
    const rect = svgEl('rect', {
      x: bx.toFixed(1),
      y: (pad.top + plotH - bh).toFixed(1),
      width: barW.toFixed(1),
      height: bh.toFixed(1),
      rx: Math.min(5, barW / 2).toFixed(1),
      fill: val === 0 ? 'var(--chart-track)' : fill,
    });

    if (interactive) {
      const hitArea = svgEl('rect', {
        x: (pad.left + slotW * idx).toFixed(1),
        y: pad.top,
        width: slotW.toFixed(1),
        height: plotH + 22,
        fill: 'transparent',
        class: 'gd-chart-hit',
        role: 'button',
        tabindex: 0,
        'aria-label': `${bar.label || '第' + (idx + 1) + '项'}：${val}`,
      });
      hitArea.addEventListener('click', () => opts.onBarClick(bar, idx));
      hitArea.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        opts.onBarClick(bar, idx);
      });
      svg.append(rect, hitArea);
    } else {
      svg.appendChild(rect);
    }

    if (bar?.label && (idx % labelStep === 0 || idx === bars.length - 1)) {
      const t = svgEl('text', {
        x: cx.toFixed(1),
        y: height - 8,
        'text-anchor': 'middle',
        fill: 'var(--text-muted)',
        'font-size': axisFont,
      });
      t.textContent = bar.label;
      svg.appendChild(t);
    }
  });

  container.replaceChildren();
  const wrap = document.createElement('div');
  wrap.className = interactive ? 'gd-chart-wrap is-scrollable' : 'gd-chart-wrap';
  wrap.appendChild(svg);
  container.appendChild(wrap);
}

/**
 * SVG 进度环（支持单目标值或目标区间 [min, max] 三色状态：低于下限黄、区间内绿、超过上限蓝）
 * @param {HTMLElement} container
 * @param {number} value
 * @param {number} max
 * @param {{
 *   size?: number,
 *   strokeWidth?: number,
 *   label?: string,
 *   sublabel?: string,
 *   unit?: string,
 *   status?: 'low' | 'ok' | 'high',
 *   color?: string,
 *   targetRange?: [number, number] | { min: number, max: number },
 * }} [opts]
 */
export function ring(container, value, max, opts = {}) {
  const size = opts.size || 136;
  const strokeWidth = opts.strokeWidth || 12;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const band = normalizeTargetBand(opts);
  const safeVal = Math.max(0, Number(value) || 0);
  const safeMax = Math.max(
    1,
    Number(max) || (band && Number.isFinite(band.max) ? band.max : 100)
  );
  const ratio = Math.min(1, safeVal / safeMax);
  const offset = circumference * (1 - ratio);

  let computedStatus = opts.status;
  if (!computedStatus && band && Number.isFinite(band.min) && Number.isFinite(band.max)) {
    if (safeVal < band.min) computedStatus = 'low';
    else if (safeVal <= band.max) computedStatus = 'ok';
    else computedStatus = 'high';
  }

  const strokeColor = opts.color || statusColor(computedStatus, 'var(--color-primary)');

  const svg = svgEl('svg', {
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    role: 'img',
    'aria-label': opts.ariaLabel || `进度 ${safeVal}/${safeMax}`,
  });

  const cx = size / 2;
  const cy = size / 2;

  // 底轨圆环
  svg.appendChild(
    svgEl('circle', {
      cx,
      cy,
      r: radius,
      fill: 'none',
      stroke: 'var(--chart-track)',
      'stroke-width': strokeWidth,
    })
  );

  // 进度圆弧
  if (safeVal > 0) {
    svg.appendChild(
      svgEl('circle', {
        cx,
        cy,
        r: radius,
        fill: 'none',
        stroke: strokeColor,
        'stroke-width': strokeWidth,
        'stroke-linecap': 'round',
        'stroke-dasharray': circumference.toFixed(2),
        'stroke-dashoffset': offset.toFixed(2),
        transform: `rotate(-90 ${cx} ${cy})`,
      })
    );
  }

  // 若提供目标区间下限，在环上绘制下限刻度小点提示
  if (band && Number.isFinite(band.min) && band.min > 0 && band.min < safeMax) {
    const minAngle = (band.min / safeMax) * 2 * Math.PI - Math.PI / 2;
    const mx = cx + radius * Math.cos(minAngle);
    const my = cy + radius * Math.sin(minAngle);
    svg.appendChild(
      svgEl('circle', {
        cx: mx.toFixed(1),
        cy: my.toFixed(1),
        r: 2.5,
        fill: 'var(--bg-surface)',
      })
    );
  }

  const mainText = opts.label !== undefined ? opts.label : `${safeVal}${opts.unit || ''}`;
  const subText =
    opts.sublabel !== undefined
      ? opts.sublabel
      : band && Number.isFinite(band.min) && Number.isFinite(band.max)
        ? `目标 ${band.min}–${band.max}${opts.unit || ''}`
        : `/ ${safeMax}${opts.unit || ''}`;

  const centerMain = svgEl('text', {
    x: cx,
    y: cy - 2,
    class: 'gd-ring-main',
    'text-anchor': 'middle',
    'dominant-baseline': 'central',
    fill: 'var(--text-main)',
    'font-size': Math.round(size * 0.165),
    'font-weight': 600,
  });
  centerMain.textContent = mainText;
  svg.appendChild(centerMain);

  if (subText) {
    const centerSub = svgEl('text', {
      x: cx,
      y: cy + Math.round(size * 0.16),
      'text-anchor': 'middle',
      'dominant-baseline': 'central',
      fill: 'var(--text-muted)',
      'font-size': Math.max(11, Math.round(size * 0.088)),
    });
    centerSub.textContent = subText;
    svg.appendChild(centerSub);
  }

  container.replaceChildren();
  const wrap = document.createElement('div');
  wrap.className = 'gd-ring-wrap';
  wrap.appendChild(svg);
  container.appendChild(wrap);
}
