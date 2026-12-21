import { addDays, isValidDateKey } from '../../core/date.js';

export const measures = [
  { key: 'waist', label: '腰围', min: 35, max: 200, sites: ['肚脐高度', '最细处'] },
  { key: 'chest', label: '胸围', min: 30, max: 250 },
  { key: 'arm', label: '上臂', min: 5, max: 100, sites: ['放松最粗处'] },
];

export function cleanMeasurement(raw) {
  const row = { date: raw.date };
  if (!isValidDateKey(raw.date)) throw new Error('请选择有效日期');
  for (const { key, label, min, max, sites } of measures) {
    const text = String(raw[key] ?? '').trim();
    const n = text === '' ? null : Number(text);
    if (n !== null && (!/^\d+(\.\d)?$/.test(text) || n < min || n > max))
      throw new Error(`${label}请输入 ${min}–${max} cm，最多一位小数`);
    row[key] = n;
    if (sites) {
      const site = String(raw[key + 'Site'] ?? '').trim();
      if (n !== null && !site) throw new Error('请填写' + label + '测量位置');
      row[key + 'Site'] = site;
    }
  }
  if (measures.every(({ key }) => row[key] === null)) throw new Error('至少填写一项围度');
  return row;
}

export function photoDimensions(w, h) {
  if (![w,h].every(n => Number.isFinite(n) && n > 0)) throw new Error('无法读取图片尺寸');
  const ratio = Math.min(1, 1080 / Math.max(w,h));
  return [w,h].map(n => Math.max(1, Math.round(n * ratio)));
}

export function measurementTrend(rows, key, days, today) {
  const series = rows.filter(r => isValidDateKey(r.date) && r.date <= today && Number.isFinite(r[key]))
    .sort(chronological).map(r=>({date:r.date,label:r.date.slice(5),value:r[key],site:r[key+'Site']}));
  const since = days ? addDays(today, 1-days) : '';
  const latest = series.at(-1), previous = series.at(-2);
  return {points:series.filter(p=>p.date >= since),latest,previous,
    change:previous ? Number((latest.value - previous.value).toFixed(1)) : null};
}

export function chronological(a,b) {
  return a.date.localeCompare(b.date) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
}
