import { savePhotoMeal } from './eaten-store.js';
import { mealName, fitImage } from './eaten-logic.js';
import { pickPhotos, thumbnail } from './photo-picker.js';
import { COMPAT, serviceName } from '../../core/compatible-provider.js';
import { formatDateCN } from '../../core/date.js';
import { normalizeInlineImage, resolveAIConfig } from '../../core/ai-client.js';
import {
  makeMeal,
  photoIssues,
  photoConfirmState,
  scaleVisionItem,
  formatGramsRange,
  composeVisionMealNote,
  createBlankVisionItem,
  toastSavedText,
  fmtKcal,
} from './logic.js';
import {
  VISION_JSON_SCHEMA,
  VISION_SYSTEM_INSTRUCTION,
  photoPrompt,
  buildVisionPrompt,
  validateVisionReply,
} from './ai-prompts.js';
import {
  controls,
  fieldsFor,
  nutritionSpec,
  fmt,
  meta,
  refresh,
  grid,
  stepperFor,
  mealPicker,
  notifySuccess,
} from './controls.js';

export const MAX_VISION_PHOTOS = 4;
export const VISION_IMAGE_MAX_EDGE = 1536;
export const VISION_IMAGE_JPEG_QUALITY = 0.8;
const PHOTO_CONFIRM_TEXT = '记下';
const DETAIL_FIELD_KEYS = ['cookingMethod', 'kcal', 'protein', 'carbs', 'fat', 'confidence', 'note'];
const CHEVRON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
const CLOSE_MINI_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function dateLabel(ctx, date) {
  try {
    const fn = ctx.date?.formatDateCN ?? formatDateCN;
    return fn(date, { withWeekday: false });
  } catch {
    return date;
  }
}

function bytesToBase64(uint8) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(uint8).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < uint8.length; i += chunk) {
    binary += String.fromCharCode(...uint8.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const EXT_MIME_MAP = Object.freeze({
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
});

export function inferImageMimeType(name, rawMime) {
  const mime = typeof rawMime === 'string' ? rawMime.trim().toLowerCase() : '';
  if (mime && mime !== 'application/octet-stream' && mime !== 'binary/octet-stream') {
    return mime === 'image/jpg' ? 'image/jpeg' : mime;
  }
  const dot = typeof name === 'string' ? name.lastIndexOf('.') : -1;
  const ext = dot >= 0 ? name.slice(dot + 1).trim().toLowerCase() : '';
  if (ext && Object.hasOwn(EXT_MIME_MAP, ext)) {
    return EXT_MIME_MAP[ext];
  }
  return mime;
}

function patchDataUrlMime(dataUrl, blob) {
  const m = /^data:([^;,]*);base64,([\s\S]+)$/i.exec(dataUrl);
  if (!m) return dataUrl;
  const current = m[1].trim().toLowerCase();
  if (current && current !== 'application/octet-stream' && current !== 'binary/octet-stream') {
    return dataUrl;
  }
  const inferred = inferImageMimeType(blob?.name, blob?.type);
  return inferred ? `data:${inferred};base64,${m[2]}` : dataUrl;
}

function readBlobAsDataUrl(blob) {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(patchDataUrlMime(String(reader.result || ''), blob));
      reader.onerror = () => reject(new Error('读取照片失败，请重试'));
      reader.readAsDataURL(blob);
    });
  }
  if (typeof blob?.arrayBuffer === 'function') {
    return blob.arrayBuffer().then((buf) => {
      const mime = inferImageMimeType(blob?.name, blob?.type) || 'application/octet-stream';
      return `data:${mime};base64,${bytesToBase64(new Uint8Array(buf))}`;
    });
  }
  return Promise.reject(new Error('当前环境无法读取图片文件'));
}

/**
 * 读取并压缩餐食照片（浏览器端缩放到长边 ≤ 1536px、质量 0.80 的 JPEG，对齐 Gemini 768×2 瓦片细节并控制上传体积；测试环境优雅回退）
 * @param {any} fileOrObj
 * @param {{ maxEdge?: number, quality?: number }} [opts]
 */
export async function prepareVisionPhoto(fileOrObj, opts = {}) {
  if (!fileOrObj) throw new Error('请选择有效的照片');

  // 已预处理的图片对象（供单测或直接传入）
  if (typeof fileOrObj === 'object' && (fileOrObj.data || fileOrObj.dataUrl) && !(typeof Blob !== 'undefined' && fileOrObj instanceof Blob)) {
    const norm = normalizeInlineImage(fileOrObj);
    const dataUrl = fileOrObj.dataUrl || `data:${norm.mimeType};base64,${norm.data}`;
    return {
      name: String(fileOrObj.name || '餐食照片'),
      mimeType: norm.mimeType,
      data: norm.data,
      dataUrl,
      decoded: true,
    };
  }

  const rawDataUrl = await readBlobAsDataUrl(fileOrObj);
  const maxEdge = opts.maxEdge ?? VISION_IMAGE_MAX_EDGE;
  const quality = opts.quality ?? VISION_IMAGE_JPEG_QUALITY;
  const canDecodeInDom = typeof document !== 'undefined' && typeof Image !== 'undefined';

  if (canDecodeInDom) {
    try {
      const compressedUrl = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const srcW = img.naturalWidth || img.width || 1;
          const srcH = img.naturalHeight || img.height || 1;
          const [targetW,targetH] = fitImage(srcW,srcH,maxEdge);
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          try {
            const ctx2d = canvas.getContext('2d');
            if (!ctx2d) {
              reject(new Error('无法创建图片压缩画布'));
              return;
            }
            ctx2d.fillStyle = '#ffffff';
            ctx2d.fillRect(0, 0, targetW, targetH);
            ctx2d.drawImage(img, 0, 0, targetW, targetH);
            const jpeg = canvas.toDataURL('image/jpeg', quality);
            if (!jpeg.startsWith('data:image/jpeg;base64,')) {
              reject(new Error('浏览器未能将照片编码为 JPEG'));
              return;
            }
            resolve(jpeg);
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        };
        img.onerror = () => reject(new Error('无法解码图片'));
        img.src = rawDataUrl;
      });
      const norm = normalizeInlineImage(compressedUrl);
      return {
        name: String(fileOrObj.name || '餐食照片'),
        mimeType: norm.mimeType,
        data: norm.data,
        dataUrl: compressedUrl,
        decoded: true,
      };
    } catch {
      // 若浏览器不支持解码某种格式（如部分环境下的特殊 HEIC 编码），回退原始 DataURL 并标记 decoded: false
    }
  }

  const norm = normalizeInlineImage(rawDataUrl);
  return {
    name: String(fileOrObj.name || '餐食照片'),
    mimeType: norm.mimeType,
    data: norm.data,
    dataUrl: rawDataUrl,
    decoded: !canDecodeInDom,
  };
}

/**
 * 渲染可交互的识别结果预览：
 * - 每项可改名字、改克数（营养按比例联动，支持 −/＋ 步进）、展开微调营养与做法、删除单条、补录一条
 * - 实时运行任务22 的 photoIssues 与确认门槛（离谱值警告须打开核对开关，不可能数值直接标红锁死）
 */
export function mountVisionPreview(ctx, initialItems, host, opts = {}) {
  const { stack, card, el, field, btn, note } = controls(ctx);
  let acknowledged = null;
  let seq = 0;

  const fixedGramUnit = {
    getValue: () => '克',
    input: { addEventListener() {} },
  };

  function makeEntry(item, forceOpenDetails = false) {
    const uid = `vi_${++seq}`;
    const hasValidAnchor =
      Number.isFinite(item.grams) &&
      item.grams > 0 &&
      ['kcal', 'protein', 'carbs', 'fat'].every((k) => Number.isFinite(item[k]) && item[k] >= 0);

    const entry = {
      uid, original:item,
      gramsMin: Number.isFinite(item.gramsMin) && item.gramsMin > 0 ? item.gramsMin : null,
      gramsMax: Number.isFinite(item.gramsMax) && item.gramsMax > 0 ? item.gramsMax : null,
      isManualAdd: Boolean(item.isManualAdd),
      forceOpenDetails,
      anchor: hasValidAnchor
        ? {
            grams: item.grams,
            kcal: item.kcal,
            protein: item.protein,
            carbs: item.carbs,
            fat: item.fat,
          }
        : null,
      form: null,
      rowTitleEl: el('div', { className: 'gd-list-title' }),
      rowSubEl: el('div', { className: 'gd-list-sub tabular' }),
      rowNoteEl: el('div', { className: 'gd-list-sub hidden' }),
      rowProteinEl: el('span', { className: 'tabular' }),
      rowBadgeHolder: el('span'),
      liveMacroEl: el('p', { className: 'text-sm text-muted tabular' }),
      rowDetailsEl: null,
      detailsEl: null,
    };

    const form = fieldsFor(
      ctx,
      {
        name: ['食物名称'],
        grams: ['实际克数', 'number', { unit: 'g' }],
        cookingMethod: ['烹饪做法（选填）', 'text', { placeholder: '如：炒、炸、水煮、清蒸' }],
        kcal: nutritionSpec.kcal,
        protein: nutritionSpec.protein,
        carbs: nutritionSpec.carbs,
        fat: nutritionSpec.fat,
        confidence: ['可信度（0–1）', 'number'],
        note: ['估算备注'],
      },
      {
        ...item,
        cookingMethod: item.cookingMethod ?? '',
      }
    );
    entry.form = form;

    const applyGramsLinkage = () => {
      const nextGrams = form.fields.grams.getValue();
      if (entry.anchor && Number.isFinite(nextGrams) && nextGrams > 0) {
        const scaled = scaleVisionItem(entry.anchor, nextGrams);
        if (scaled) {
          for (const k of ['kcal', 'protein', 'carbs', 'fat']) {
            if (scaled[k] !== null) form.fields[k].setValue(scaled[k]);
          }
        }
      }
      sync();
    };

    const reanchorNutrients = () => {
      const raw = form.read();
      if (
        Number.isFinite(raw.grams) &&
        raw.grams > 0 &&
        ['kcal', 'protein', 'carbs', 'fat'].every((k) => Number.isFinite(raw[k]) && raw[k] >= 0)
      ) {
        entry.anchor = {
          grams: raw.grams,
          kcal: raw.kcal,
          protein: raw.protein,
          carbs: raw.carbs,
          fat: raw.fat,
        };
      }
      sync();
    };

    form.fields.grams.input.addEventListener('input', applyGramsLinkage);
    for (const k of ['kcal', 'protein', 'carbs', 'fat']) {
      form.fields[k].input.addEventListener('input', reanchorNutrients);
    }

    entry.gramsStepper = stepperFor(ctx, form.fields.grams, fixedGramUnit, applyGramsLinkage);

    const detailFields = {
      cookingMethod: form.fields.cookingMethod,
      carbs: form.fields.carbs,
      fat: form.fields.fat,
      confidence: form.fields.confidence,
      note: form.fields.note,
    };

    entry.detailsEl = el(
      'details',
      { className: 'diet-details', ...(forceOpenDetails ? { open: true } : {}) },
      el('summary', { 'data-press': '0.985' }, '微调做法、营养数值与备注'),
      el('div', { className: 'diet-details-body stack-md' }, grid(ctx, detailFields, ['cookingMethod', 'note']))
    );

    return entry;
  }

  const entries = (Array.isArray(initialItems) ? initialItems : []).map((it) =>
    makeEntry(it, Boolean(it?.isManualAdd))
  );

  const totalsBar = el('div', { className: 'diet-vision-summary-bar tabular' });
  const summary = el('div', { className: 'diet-check hidden', role: 'status', 'aria-live': 'polite' });
  const cardsContainer = stack();
  const ack = field({ type: 'switch', label: '这些数值我已核对，按当前数值记入' });
  const gateText = el('p', { className: 'diet-check-title' });
  const gate = el('div', { className: 'diet-check hidden' }, gateText, ack.el);

  const addItemBtn = btn('＋ 补一项遗漏食物', () => {
    const added = makeEntry(createBlankVisionItem(), true);
    entries.push(added);
    rebuildCards();
    sync();
    added.form.fields.name.input?.focus?.();
  }, 'tinted', { block: true });

  function readEntries() {
    return entries.map((entry) => {
      const raw = entry.form.read();
      const method = String(raw.cookingMethod ?? '').trim();
      const out = {
        name: raw.name,
        grams: raw.grams,
        kcal: raw.kcal,
        protein: raw.protein,
        carbs: raw.carbs,
        fat: raw.fat,
        confidence: raw.confidence,
        note: raw.note,
      };
      if (Number.isSafeInteger(entry.original.group)) out.group=entry.original.group;
      out.calibrated = entry.isManualAdd || ['name','grams','protein','kcal','carbs','fat'].some(k=>(raw[k]??null)!==(entry.original[k]??null));
      if (method) out.cookingMethod = method;
      if (entry.gramsMin !== null) out.gramsMin = entry.gramsMin;
      if (entry.gramsMax !== null) out.gramsMax = entry.gramsMax;
      return out;
    });
  }

  function rebuildCards() {
    if (entries.length === 0) {
      cardsContainer.replaceChildren(
        note('已移除全部识别条目；可点下方「＋ 补一项遗漏食物」手动补充，或重新识别。')
      );
      return;
    }

    const rowNodes = entries.map((entry, idx) => {
      const chevronWrap = el('span', { className: 'diet-vision-chevron', 'aria-hidden': 'true' });
      chevronWrap.innerHTML = CHEVRON_SVG;

      const delBtn = el(
        'button',
        {
          type: 'button',
          className: 'gd-btn gd-btn-ghost diet-item-del-btn',
          'data-press': '0.95',
          'aria-label': `删除第 ${idx + 1} 项`,
          onClick: () => {
            const pos = entries.indexOf(entry);
            if (pos >= 0) {
              entries.splice(pos, 1);
              rebuildCards();
              sync();
            }
          },
        },
        '删除'
      );

      const summaryEl = el(
        'summary',
        { 'data-press': '0.985' },
        el(
          'div',
          { className: 'gd-list-main' },
          entry.rowTitleEl,
          entry.rowSubEl,
          entry.rowNoteEl
        ),
        el(
          'div',
          { className: 'gd-list-right' },
          entry.rowBadgeHolder,
          entry.rowProteinEl,
          chevronWrap
        )
      );

      const rowDetails = el(
        'details',
        {
          className: 'diet-vision-row',
          ...(entry.forceOpenDetails || entry.rowDetailsEl?.open ? { open: true } : {}),
        },
        summaryEl,
        el(
          'div',
          { className: 'diet-vision-row-body stack-md' },
          entry.form.fields.name.el,
          entry.gramsStepper,
          grid(ctx,{protein:entry.form.fields.protein,kcal:entry.form.fields.kcal}),
          entry.liveMacroEl,
          entry.detailsEl,
          el('div', { className: 'diet-item-del-row' }, delBtn)
        )
      );
      entry.rowDetailsEl = rowDetails;
      return rowDetails;
    });

    cardsContainer.replaceChildren(
      card({
        className: 'gd-list-card',
        children: rowNodes,
      })
    );
  }

  function sync() {
    const next = readEntries();
    const { issues } = photoIssues(next);
    let state = photoConfirmState(issues, acknowledged);
    if (acknowledged !== null && acknowledged !== state.signature) {
      acknowledged = null;
      ack.setValue(false);
      state = photoConfirmState(issues, null);
    }

    // 更新合计栏（参考值提示）
    const totalProtein = next.reduce((s, r) => s + (Number.isFinite(r.protein) && r.protein > 0 ? r.protein : 0), 0);
    const totalKcal = next.reduce((s, r) => s + (Number.isFinite(r.kcal) && r.kcal > 0 ? r.kcal : 0), 0);
    totalsBar.replaceChildren(
      el('span', { className: 'font-semibold' }, `共 ${next.length} 项 · 蛋白 ${fmt(totalProtein)} g · ${fmtKcal(totalKcal)} 千卡`),
      el(
        'span',
        { className: 'diet-vision-summary-meta' },
        opts.modelLabel ? el('span', null, opts.modelLabel) : null,
        ctx.ui.badge('AI 估算 · 参考值')
      )
    );

    // 同步每行标题、13px 说明、右侧蛋白克数与异常展开
    entries.forEach((entry, i) => {
      const cur = next[i];
      const method = cur.cookingMethod && cur.cookingMethod !== '未知' ? cur.cookingMethod : '';
      const baseName = String(cur.name || '').trim() || `第 ${i + 1} 项（待填名称）`;
      entry.rowTitleEl.textContent = method ? `${baseName} · ${method}` : baseName;

      const rangeText = formatGramsRange(entry);
      let confText = '';
      let lowConf = false;
      if (entry.isManualAdd) {
        confText = '手动补录';
      } else if (Number.isFinite(cur.confidence)) {
        const pct = Math.round(Math.max(0, Math.min(1, cur.confidence)) * 100);
        lowConf = cur.confidence < 0.65;
        confText = lowConf ? `可信度 ${pct}% · 偏低` : `可信度 ${pct}%`;
      }

      const subParts = [
        Number.isFinite(cur.grams) && cur.grams > 0 ? `${fmt(cur.grams)} g` : '克数待填',
        cur.calibrated ? '已校准' : 'AI 估算',
        rangeText || '',
        Number.isFinite(cur.kcal) && cur.kcal >= 0 ? `${fmtKcal(cur.kcal)} 千卡` : '',
        confText,
      ].filter(Boolean);
      entry.rowSubEl.textContent = subParts.join(' · ');

      const trimmedNote = typeof cur.note === 'string' ? cur.note.trim() : '';
      entry.rowNoteEl.textContent = trimmedNote;
      entry.rowNoteEl.classList.toggle('hidden', !trimmedNote);

      entry.rowProteinEl.textContent = Number.isFinite(cur.protein) && cur.protein >= 0 ? `${fmt(cur.protein)} g` : '';
      entry.liveMacroEl.textContent = `蛋白 ${fmt(cur.protein)} g · ${fmtKcal(cur.kcal)} 千卡 · 碳水 ${fmt(cur.carbs)} g · 脂肪 ${fmt(cur.fat)} g`;

      const itemIssues = issues.filter((x) => x.index === i);
      const hasItemError = itemIssues.some((x) => x.level === 'error');
      const hasItemWarn = !hasItemError && itemIssues.length > 0;
      // replaceChildren(null) 会把 null 当字符串塞进去，行右侧就出现「null 36 g」；没有徽标时必须清空
      const rowBadge = hasItemError
        ? ctx.ui.badge('待修正', 'danger')
        : hasItemWarn || lowConf
          ? ctx.ui.badge('待核对', 'warning')
          : null;
      if (rowBadge) entry.rowBadgeHolder.replaceChildren(rowBadge);
      else entry.rowBadgeHolder.replaceChildren();

      let needExpandDetails = false;
      for (const [k, f] of Object.entries(entry.form.fields)) {
        const mine = itemIssues.filter((x) => x.fields.includes(k));
        const bad = mine.some((x) => x.level === 'error');
        const odd = !bad && mine.length > 0;
        f.el.classList.toggle('diet-flag-error', bad);
        f.el.classList.toggle('diet-flag-warn', odd);
        if (bad) f.input.setAttribute('aria-invalid', 'true');
        else f.input.removeAttribute('aria-invalid');
        if ((bad || odd) && DETAIL_FIELD_KEYS.includes(k)) {
          needExpandDetails = true;
        }
      }
      if ((hasItemError || hasItemWarn) && entry.rowDetailsEl) {
        entry.rowDetailsEl.open = true;
      }
      if (needExpandDetails && entry.detailsEl) {
        entry.detailsEl.open = true;
      }
    });

    if (entries.length === 0) {
      summary.className = 'diet-check hidden';
      summary.replaceChildren();
      gate.className = 'diet-check hidden';
    } else {
      summary.className = issues.length ? 'diet-check ' + (state.errors ? 'is-error' : 'is-warn') : 'diet-check hidden';
      summary.replaceChildren(
        ...(issues.length
          ? [
              el(
                'p',
                { className: 'diet-check-title' },
                state.errors
                  ? `有 ${state.errors} 处数值不可能或缺漏，请修正标红项后再记入`
                  : `有 ${state.warnings} 处数值明显超出一餐常见范围，请逐项核对`
              ),
              el(
                'ul',
                null,
                issues.map((x) => el('li', null, x.message))
              ),
            ]
          : [])
      );

      gate.className =
        state.errors || state.needsAck
          ? 'diet-check ' + (state.errors ? 'is-error' : 'is-warn')
          : 'diet-check hidden';
      gateText.textContent = state.errors
        ? '有数值无效，暂时不能记入'
        : state.canConfirm
          ? '已核对，可以点下方按钮记入'
          : '核对无误后打开下面的开关，才能记入';
      ack.el.classList.toggle('hidden', !state.needsAck);
    }

    opts.onUpdate?.(next, state);
    const extBtn = opts.getConfirmButton?.();
    if (extBtn) extBtn.disabled = !state.canConfirm;
  }

  ack.input.addEventListener('change', () => {
    acknowledged = ack.getValue()
      ? photoConfirmState(photoIssues(readEntries()).issues).signature
      : null;
    sync();
  });

  rebuildCards();

  const prefixNodes = Array.isArray(opts.prependNodes) ? opts.prependNodes : [];
  host.replaceChildren(...prefixNodes, totalsBar, summary, cardsContainer, addItemBtn, gate);
  host.oninput = sync;
  host.onchange = sync;
  sync();
  queueMicrotask(sync);

  return {
    getItems: readEntries,
    isCalibrated: () => entries.length!==initialItems.length || readEntries().some(i=>i.calibrated),
    getAcknowledged: () => acknowledged,
    getConfirmState: () => photoConfirmState(photoIssues(readEntries()).issues, acknowledged),
    sync,
  };
}

/**
 * 校验并写入饮食记录表（与存为食物、常吃食物、常用组合使用完全相同的 meals 快照结构）
 */
export async function commitVisionMeals(ctx, items, { date, mealType, acknowledged, onLogged, name, image, recognizedName, calibrated = false, saveRecords, deferRefresh = false }) {
  const result = validateVisionReply(items, { normalize: false });
  if (!result.ok) throw Error(result.errors.join('；'));
  if (!photoConfirmState(photoIssues(items).issues, acknowledged).canConfirm) {
    throw Error('有数值明显超出一餐常见范围：请核对后打开预览底部的「这些数值我已核对」再记入');
  }
  let records = result.data.map((item,index) =>
    makeMeal(
      {
        name: item.name,
        grams: item.grams,
        amount: item.grams,
        unit: '克',
        kcal: item.kcal,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        confidence: item.confidence,
        note: composeVisionMealNote(item),
        source: 'AI 估算', calibrated:Boolean(items[index]?.calibrated),
      },
      { ...meta(ctx, 'meal'), date, mealType }
    )
  );
  let photo=null;
  try { photo=await thumbnail(image); } catch { ctx.toast('照片无法生成缩略图，将只保存组合与营养。'); }
  if (saveRecords) records=await saveRecords(records);
  else await savePhotoMeal(ctx,records,{name:name?.trim(),photo,calibrated,recognizedName});
  onLogged?.(records, 'AI 估算');
  notifySuccess(ctx, toastSavedText(records, 'AI 估算'));
  if (!deferRefresh) refresh(ctx);
  return records;
}

/**
 * 复制粘贴桥接模式（离线、未配置密钥或用户手动切换时使用）
 */
export function openPhotoBridge(ctx, date, group, extra = {}) {
  const mealType = mealPicker(ctx, group, '入账餐次');
  const name=ctx.ui.field({label:'组合名称',value:''});
  let suggested='';
  let sheet = null;
  let previewCtrl = null;

  const confirmButton = () =>
    [...(sheet?.bodyEl?.querySelectorAll?.('button') ?? [])].find(
      (b) => (b.querySelector?.('[data-fx-label]')?.textContent ?? b.textContent).trim() === PHOTO_CONFIRM_TEXT
    );

  const reasonPrefix =
    extra.fallbackReason === 'offline'
      ? '当前处于离线状态，已自动切换为复制粘贴桥接。'
      : extra.fallbackReason === 'no_key' ? '本机未设置密钥，已使用复制粘贴桥接。' : '';
  const descText = `${extra.fallbackReason === 'incomplete' ? '兼容服务地址或模型未配置，已切换为复制粘贴桥接。' : reasonPrefix}复制提示词，在 ChatGPT / Gemini 附上餐食照片；贴回回复后核对餐次和份量再入账。`;

  sheet = ctx.ai.openSheet({
    title: '拍照估算',
    description: `${dateLabel(ctx, date)} · ${descText}`,
    prompt: photoPrompt(extra.initialNote || ''),
    validator: (items) => {
      suggested=typeof items?.mealName==='string'?items.mealName.trim():'';
      const r = validateVisionReply(items);
      return r.ok ? { ...r, warnings: [] } : r;
    },
    confirmText: PHOTO_CONFIRM_TEXT,
    renderPreview: (items, host, update) => {
      suggested=suggested || mealName(items);
      name.setValue(suggested);
      previewCtrl = mountVisionPreview(ctx, items, host, {
        prependNodes: [name.el,mealType.el],
        onUpdate: (next) => update(next),
        getConfirmButton: confirmButton,
      });
    },
    onConfirm: async (items) => {
      await commitVisionMeals(ctx, items, {
        date,
        mealType: mealType.getValue(),
        acknowledged: previewCtrl?.getAcknowledged() ?? null,
        onLogged: extra.onLogged, name:name.getValue(), image:extra.image, recognizedName:suggested, calibrated:previewCtrl?.isCalibrated(),
      });
    },
  });
  sheet.bodyEl?.prepend?.(controls(ctx).btn('从常吃的里选',()=>{sheet.close();openEatenRoute(ctx,date);},'tinted',{block:true}));

  return sheet;
}

/**
 * Gemini 直连拍照识别面板：
 * 多张照片（俯拍 + 侧拍）→ 可选一句补充说明 → 点「开始 AI 识别」才发送 → 错误中文重试或回退桥接 → 交互式预览确认入账
 * 选好照片后不自动识别：先给机会写一句补充说明（份量、汤喝没喝），再一起交给 AI；
 * 识别完也能点「补充说明，重新识别」回到这一步，用同样的照片加上说明再识别一次。
 */
export function openDirectVisionSheet(ctx, date, group, cfg, extra = {}) {
  const provider = cfg.provider || 'gemini';
  const recipient = provider === 'relay' ? '我的服务器及其配置的模型服务' : provider === COMPAT ? new URL(cfg.baseURL).host : 'Google Gemini';
  const { stack, btnRow, btn, saveBtn, field, note, el } = controls(ctx);
  const mealType = mealPicker(ctx, group, '入账餐次');

  const name=field({label:'组合名称',value:''});
  let recognizedName='';
  const photos = [];
  let closed=false;
  let inFlightController = null;
  let previewCtrl = null;
  let currentItems = [];
  let sheetRef = null;

  const cameraInput = el('input', {
    type: 'file',
    accept: 'image/*',
    capture: 'environment',
    className: 'hidden',
  });
  const albumInput = el('input', {
    type: 'file',
    accept: 'image/*',
    multiple: true,
    className: 'hidden',
  });

  const extraNoteField = field({
    label: '补充说明（选填）',
    type: 'text',
    value: extra.initialNote || '',
    placeholder: '如：麻辣烫中份加牛肉，没喝汤',
    hint: '写清份量、汤底有没有喝或隐藏配料，估算更准；写好后点下方「开始 AI 识别」。',
  });

  const photoGridHost = el('div', { className: 'hidden' });
  const statusHost = stack();
  const uploadBlock = stack();
  const previewSection = el('div', { className: 'stack-md hidden' });
  const previewBody = stack();
  const stickyActionBar = el('div', { className: 'diet-sheet-sticky-bar' });

  const shootBtn = btn('拍照', () => cameraInput.click(), 'tinted');
  const albumBtn = btn('相册选图', () => albumInput.click(), 'secondary');

  const runBtn = btn(
    '开始 AI 识别',
    async () => {
      await runRecognition();
    },
    'primary',
    { block: true }
  );
  runBtn.disabled = true;

  const rerunBtn = btn(
    '重新选图',
    () => pickPhotos(async files=>{photos.length=0;resetPreview();await addFiles(files);},err=>ctx.toast(err.message)),
    'ghost',
    { size: 'compact' }
  );
  // 识别完想补一句说明：回到照片和说明那一步，照片保留，写好后再点「开始 AI 识别」
  const noteRerunBtn = btn(
    '补充说明，重新识别',
    () => {
      resetPreview();
      syncPhotoUI();
      extraNoteField.input.focus?.();
      if (sheetRef?.bodyEl) sheetRef.bodyEl.scrollTop = 0;
    },
    'ghost',
    { size: 'compact' }
  );

  const confirmBtn = saveBtn(PHOTO_CONFIRM_TEXT, async (b) => {
    const itemsToSave = previewCtrl ? previewCtrl.getItems() : currentItems;
    const write = () =>
      commitVisionMeals(ctx, itemsToSave, {
        deferRefresh:true,
        date,
        mealType: mealType.getValue(),
        acknowledged: previewCtrl?.getAcknowledged() ?? null,
        onLogged: extra.onLogged, name:name.getValue(), image:photos[0]?.dataUrl, recognizedName, calibrated:previewCtrl?.isCalibrated(),
      });
    if (b && ctx.ui.saveMorph) await ctx.ui.saveMorph(b, write);
    else await write();
    await sheet.close();
    refresh(ctx);
  });
  confirmBtn.disabled = true;
  confirmBtn.classList.add('hidden');
  stickyActionBar.append(runBtn, confirmBtn);

  const goToBridge = (fallbackReason) => {
    inFlightController?.abort();
    const draftNote = extraNoteField.getValue();
    const pickedMeal = mealType.getValue();
    sheet.close();
    openPhotoBridge(ctx, date, pickedMeal, {
      initialNote: draftNote,
      fallbackReason, image:photos[0]?.dataUrl,
      onLogged: extra.onLogged,
    });
  };

  const switchToBridge = () => goToBridge();
  const fallbackLink = el(
    'button',
    {
      type: 'button',
      className: 'gd-link-btn',
      'data-press': '0.95',
      onClick: switchToBridge,
    },
    '网络受限？改用复制粘贴桥接 ›'
  );

  function resetPreview() {
    const title = sheetRef?.panelEl?.querySelector?.('.gd-sheet-title');
    if (title) title.textContent = '拍照估算';
    previewCtrl = null;
    currentItems = [];
    previewBody.replaceChildren();
    uploadBlock.classList.remove('hidden');
    previewSection.classList.add('hidden');
    runBtn.classList.remove('hidden');
    confirmBtn.classList.add('hidden');
    confirmBtn.disabled = true;
  }
  extraNoteField.input.addEventListener('input', resetPreview);

  function syncPhotoUI() {
    extraNoteField.input.disabled = Boolean(inFlightController);
    const hasPhotos = photos.length > 0;
    runBtn.disabled = !hasPhotos || Boolean(inFlightController);
    shootBtn.textContent = hasPhotos ? '再拍一张' : '拍照';
    shootBtn.disabled = photos.length >= MAX_VISION_PHOTOS || Boolean(inFlightController);
    albumBtn.disabled = photos.length >= MAX_VISION_PHOTOS || Boolean(inFlightController);

    if (!hasPhotos) {
      photoGridHost.className = 'hidden';
      photoGridHost.replaceChildren();
      return;
    }

    photoGridHost.className = 'diet-photo-grid';
    photoGridHost.replaceChildren(
      ...photos.map((p, idx) => {
        const removeBtn = el('button', {
          type: 'button',
          className: 'diet-photo-remove',
          'data-press': '0.88',
          'aria-label': `移除图 ${idx + 1}`,
          onClick: () => {
            if (inFlightController) return;
            photos.splice(idx, 1);
            resetPreview();
            syncPhotoUI();
          },
        });
        removeBtn.innerHTML = CLOSE_MINI_SVG;
        return el(
          'div',
          { className: 'diet-photo-card' },
          el('img', {
            className: 'diet-photo-img',
            src: p.dataUrl,
            alt: `餐食照片 ${idx + 1}`,
          }),
          el('span', { className: 'diet-photo-tag' }, `图 ${idx + 1}`),
          removeBtn
        );
      })
    );
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const remaining = MAX_VISION_PHOTOS - photos.length;
    if (remaining <= 0) {
      ctx.toast(`单次最多上传 ${MAX_VISION_PHOTOS} 张照片`);
      return;
    }
    if (files.length > remaining) {
      ctx.toast(`最多添加 ${MAX_VISION_PHOTOS} 张，已选取前 ${remaining} 张`);
    }
    const picked = files.slice(0, remaining);
    for (const f of picked) {
      try {
        const prepared = await prepareVisionPhoto(f);
        if (closed || inFlightController || photos.length >= MAX_VISION_PHOTOS) break;
        const unsupportedRaw =
          !prepared.decoded &&
          ((provider === 'relay' && (prepared.mimeType === 'image/heic' || prepared.mimeType === 'image/heif')) ||
            (provider === COMPAT && prepared.mimeType !== 'image/jpeg'));
        if (unsupportedRaw) {
          ctx.toast('无法在本地解码这张 HEIC 照片；当前服务不支持原图直传，请从「照片图库」选图或改用复制粘贴桥接');
          continue;
        }
        if (!prepared.decoded) {
          ctx.toast('照片未能在本地解码压缩，已按原图保留；若识别失败可从「照片图库」选图或改用桥接');
        }
        resetPreview();
        photos.push(prepared);
      } catch (err) {
        ctx.toast(err?.message || '读取照片失败');
      }
    }
    syncPhotoUI();
  }

  // 选好照片只放进来，不自动识别：留时间写补充说明，再点「开始 AI 识别」
  cameraInput.addEventListener('change', async () => {
    await addFiles(cameraInput.files);
    cameraInput.value = '';
  });
  albumInput.addEventListener('change', async () => {
    await addFiles(albumInput.files);
    albumInput.value = '';
  });

  function showErrorBox(messages) {
    statusHost.replaceChildren(
      el(
        'div',
        { className: 'diet-check is-error', role: 'alert' },
        el('p', { className: 'diet-check-title' }, '识别未完成'),
        el(
          'ul',
          null,
          messages.map((m) => el('li', null, m))
        ),
        btnRow(
          btn('重新识别', () => runRecognition(), 'secondary'),
          btn('改用复制粘贴桥接', switchToBridge, 'ghost'),
          btn('从常吃的里选',()=>{sheet.close();openEatenRoute(ctx,date);},'tinted')
        )
      )
    );
  }

  async function runRecognition() {
    if (closed || !photos.length || inFlightController) return;
    const controller = new AbortController();
    inFlightController = controller;
    resetPreview();
    syncPhotoUI();

    const cancelReqBtn = btn(
      '取消识别',
      () => {
        controller.abort();
      },
      'ghost',
      { block: true }
    );

    statusHost.replaceChildren(
      ctx.ui.loadingState({ text: `正在用 ${cfg.model} 识别菜品与估算份量…` }),
      cancelReqBtn
    );

    try {
      const prompt = buildVisionPrompt(extraNoteField.getValue(), photos.length);
      const res = await ctx.ai.generateJson({
        provider, baseURL: cfg.baseURL, model: cfg.model,
        systemInstruction: VISION_SYSTEM_INSTRUCTION,
        prompt,
        images: photos.map((p) => ({ data: p.data, mimeType: p.mimeType, resolution: 'high' })),
        jsonSchema: VISION_JSON_SCHEMA,
        generationConfig: { thinkingLevel: 'medium' },
        validator: (raw) => {
          name.setValue(typeof raw?.mealName==='string' ? raw.mealName.trim() : '');
          const checked = validateVisionReply(raw, { strict: true });
          // 初始解析阶段：error 整批拒收并给出重试提示；warn 放行进入预览由核对开关把关
          return checked.ok ? { ...checked, warnings: [] } : checked;
        },
        signal: controller.signal,
      });

      if (inFlightController !== controller) return;
      inFlightController = null;
      syncPhotoUI();

      if (!res.ok) {
        if (res.code === 'NO_API_KEY' || res.code === 'OFFLINE') {
          goToBridge(res.code === 'OFFLINE' ? 'offline' : 'no_key');
          return;
        }
        if (res.code === 'CANCELLED') {
          statusHost.replaceChildren(note('已取消本次识别，可调整照片或补充说明后重新开始。'));
          return;
        }
        showErrorBox(res.errors);
        return;
      }

      statusHost.replaceChildren();
      const title=sheet.panelEl?.querySelector?.('.gd-sheet-title');
      if(title) title.textContent='确认这一餐';
      currentItems = structuredClone(res.data);
      recognizedName=name.getValue() || mealName(currentItems);
      name.setValue(recognizedName);
      uploadBlock.classList.add('hidden');
      runBtn.classList.add('hidden');
      previewSection.classList.remove('hidden');
      confirmBtn.classList.remove('hidden');

      previewCtrl = mountVisionPreview(ctx, currentItems, previewBody, {
        modelLabel: `${provider === 'relay' ? '我的服务器' : serviceName(provider)} · ${res.model || cfg.model}`,
        onUpdate: (next) => {
          currentItems = next;
        },
        getConfirmButton: () => confirmBtn,
      });
      sheet.bodyEl && (sheet.bodyEl.scrollTop = 0);
    } catch (err) {
      if (inFlightController === controller) {
        inFlightController = null;
        syncPhotoUI();
      }
      showErrorBox([err?.message || '识别出错，请重试或改用复制粘贴桥接。']);
    }
  }

  uploadBlock.append(
    stack(
      el('span', { className: 'gd-field-label' }, '餐食照片（可拍俯视＋侧视）'),
      cameraInput,
      albumInput,
      photoGridHost,
      btnRow(shootBtn, albumBtn),
      note(`拍下碗盘、筷子或手机作参照。点击识别后照片和说明将发送给 ${recipient}；营养为参考值。`)
    ),
    extraNoteField.el,
    fallbackLink
  );

  previewSection.append(name.el,mealType.el,
    note('点任意一项可微调克数、做法或营养数值'),
    btnRow(noteRerunBtn, rerunBtn),
    previewBody
  );

  const root = stack(
    uploadBlock,
    statusHost,
    previewSection,
    stickyActionBar
  );

  syncPhotoUI();

  const sheet = sheetRef = ctx.ui.openSheet({ title: '拍照估算', content: root,
    onClose() {
      closed=true;
      inFlightController?.abort();
      inFlightController = null;
    },
  });

  // 首页点击时已经完成原生选图：照片直接放进来，停在这一步让你写补充说明，点「开始 AI 识别」再发送。
  if (Array.isArray(extra.initialPhotos) && extra.initialPhotos.length > 0) {
    addFiles(extra.initialPhotos).catch(err=>ctx.toast(err.message));
  }

  return {
    ...sheet,
    addFiles,
    runRecognition,
    getPhotos: () => [...photos],
  };
}

/**
 * 饮食拍照统一入口：
 * 已配置 API 密钥且在线时打开 Gemini 直连拍照面板；未配置密钥或离线时自动退回复制粘贴桥接。
 */
export const openEatenRoute=(ctx,date)=>ctx.navigate('/diet/favorites?date='+encodeURIComponent(date));
export function startPhoto(ctx,date,group,extra={}) {
  pickPhotos(files=>!ctx.signal?.aborted && openDietPhotoFlow(ctx,date,group,{...extra,initialPhotos:files}),err=>ctx.toast(err.message));
}
export async function openDietPhotoFlow(ctx, date, group, extra = {}) {
  const cfg = await (ctx.ai?.getConfig ? ctx.ai.getConfig() : resolveAIConfig(ctx.settings));
  if (!cfg.canDirectCall || typeof ctx.ai?.generateJson !== 'function') {
    let image=extra.image;
    if(extra.initialPhotos?.length) {
      try {
        const prepared = await prepareVisionPhoto(extra.initialPhotos[0]);
        if (prepared.decoded === false) {
          ctx.toast('照片未能在本地解码生成缩略图，仍可复制提示词发给 AI 识别。');
        } else {
          image = prepared.dataUrl;
        }
      } catch {
        ctx.toast('照片格式无法读取，仍可复制提示词或选择常吃的。');
      }
    }
    return openPhotoBridge(ctx, date, group, {
      ...extra,image,
      fallbackReason: cfg.fallbackReason || 'no_key',
    });
  }
  return openDirectVisionSheet(ctx, date, group, cfg, extra);
}
