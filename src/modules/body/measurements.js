import { measures, cleanMeasurement, photoDimensions, chronological, measurementTrend } from './measurement-data.js';

const TABLE = 'measurements';
const PATH = '/body/measurements';
const SELF = '自填位置';

function isHeicFile(file) {
  const mime = typeof file?.type === 'string' ? file.type.trim().toLowerCase() : '';
  if (mime === 'image/heic' || mime === 'image/heif') return true;
  const name = typeof file?.name === 'string' ? file.name.trim().toLowerCase() : '';
  return name.endsWith('.heic') || name.endsWith('.heif');
}

export function measurementPhotoError(file) {
  return isHeicFile(file)
    ? '无法解码这张 HEIC 照片，请改从「照片图库」选择或换用 JPG/PNG；也可不附照片直接保存围度'
    : '无法读取照片，请换一张 JPG/PNG 图片；也可不附照片直接保存围度';
}

export async function compressPhoto(file) {
  const url = URL.createObjectURL(file);
  let canvas = null;
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('无法解码图片'));
      img.src = url;
    });
    canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = photoDimensions(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const pen = canvas.getContext('2d');
    if (!pen) throw new Error('无法创建图片压缩画布');
    pen.fillStyle = 'white';
    pen.fillRect(0,0,canvas.width,canvas.height);
    pen.drawImage(img,0,0,canvas.width,canvas.height);
    const jpeg = canvas.toDataURL('image/jpeg', 0.7);
    if (!jpeg.startsWith('data:image/jpeg;base64,')) throw new Error('图片压缩失败');
    return jpeg;
  } finally {
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    URL.revokeObjectURL(url);
  }
}

function openEditor(ctx, record, history, refresh) {
  const {ui} = ctx;
  const content = ui.el('div', {className:'stack-md'});
  const date = ui.field({label:'测量日期', type:'date', value: record?.date || ctx.date.todayKey()});
  content.append(date.el, ui.el('p',{className:'text-sm text-muted'},'至少填一项，每次在同一位置量。'));
  const getters = {};
  for (const {key,label,min,max,sites} of measures) {
    const f = ui.field({label,type:'number',unit:'cm',step:'0.1',min,max,value:record?.[key] ?? ''});
    content.append(f.el);
    getters[key] = () => f.input.validity.badInput ? '?' : f.input.value;
    if (!sites) continue;
    const name = key + 'Site';
    const site = record?.[name] || history.find(r => r[name])?.[name] || sites[0];
    const custom = ui.field({label:label+'自填位置', value:sites.includes(site) ? '' : site});
    const select = ui.field({type:'select', label:label+'位置', options:[...sites, SELF],
      value: sites.includes(site) ? site : SELF,
      onChange:v => custom.el.classList.toggle('hidden', v !== SELF)});
    custom.el.classList.toggle('hidden', select.getValue() !== SELF);
    content.append(select.el,custom.el);
    getters[name] = () => select.getValue() === SELF ? custom.getValue() : select.getValue();
  }

  let photo = record?.photo || null;
  const pick = ui.el('input', {type:'file',accept:'image/*',hidden:true});
  const choose = ui.button({text:'选择照片',variant:'tinted',onClick:()=>pick.click()});
  const remove = ui.button({text:'移除照片',variant:'ghost',onClick:()=>{photo=null; syncPhoto();}});
  const status = ui.el('p',{className:'text-sm text-muted',role:'status'});
  function syncPhoto() {
    remove.classList.toggle('hidden', !photo);
    status.textContent = photo ? '已附一张照片，保存后生效' : '照片选填，只在本机压缩';
  }
  syncPhoto();
  content.append(pick, ui.el('div',{className:'row-wrap'},choose,remove),status);
  const error = ui.el('p',{className:'text-sm',role:'alert'});
  const save = ui.saveButton({text:'保存',onClick: async () => {
    if (save.disabled) return;
    try {
      const raw = Object.fromEntries(Object.entries(getters).map(([k,read])=>[k,read()]));
      const row = cleanMeasurement({...raw,date:date.getValue()});
      await ui.saveMorph(save,()=>ctx.db.put(TABLE,{...record,...row,photo}));
      sheet.close();
      ctx.toast('已保存');
      await refresh();
    } catch(e) {error.textContent = e.message || '保存失败，再试一次';}
  }});
  pick.onchange = async () => {
    const file = pick.files[0];
    if (!file) return;
    choose.disabled = remove.disabled = save.disabled = true;
    status.textContent = '正在压缩照片…';
    try {photo = await compressPhoto(file); error.textContent = '';}
    catch {error.textContent = measurementPhotoError(file);}
    finally {
      pick.value = '';
      choose.disabled = remove.disabled = save.disabled = false;
      syncPhoto();
    }
  };
  const sheet = ui.openSheet({title:record?'编辑围度':'记围度',content,footer:ui.el('div',{className:'stack-xs'},error,save)});
}

function recordCard(ctx, row, edit, refresh) {
  const {ui} = ctx;
  const values = measures.filter(({key})=>Number.isFinite(row[key])).map(({key,label}) =>
    ui.el('p',{className:'tabular'},label+'　'+row[key].toFixed(1)+' cm',
      row[key+'Site'] && ui.el('small',{className:'text-muted'},' · '+row[key+'Site'])));
  if (typeof row.photo === 'string' && row.photo.startsWith('data:image/jpeg;base64,')) {
    const full = () => ui.openSheet({title:'测量照片',content:ui.el('img',{className:'body-measure-photo',src:row.photo,alt:row.date+'测量照片'})});
    values.push(ui.el('button',{type:'button',className:'body-measure-thumb','aria-label':'查看测量照片','data-press':'0.95',onClick:full},
      ui.el('img',{src:row.photo,alt:'',loading:'lazy'})));
  }
  const del = async () => {
    if (!await ui.confirmDialog({title:'删除这条围度？',message:'记录和附带的照片都将删除。',confirmText:'删除',danger:true})) return;
    try {await ctx.db.delete(TABLE,row.id); ctx.toast('已删除'); await refresh();}
    catch {ctx.toast('删除失败，再试一次');}
  };
  return ui.card({title:row.date,children:values,footer:ui.el('div',{className:'row-wrap'},
    ui.button({text:'编辑',variant:'tinted',onClick:edit}),ui.button({text:'删除',variant:'ghost',onClick:del}))});
}

function trendCard(ctx,rows) {
  const {ui} = ctx;
  let key = 'waist', days = 30;
  const summary = ui.el('p',{className:'tabular','aria-live':'polite'});
  const chart = ui.el('div');
  function draw() {
    const {points,latest,previous,change} = measurementTrend(rows,key,days,ctx.date.todayKey());
    summary.textContent = latest ? '最近 '+latest.date+' · '+latest.value.toFixed(1)+' cm'+
      (previous ? '，比上次 '+(change>0?'+':'')+change.toFixed(1)+' cm' : '，首次记录')+
      (previous && previous.site !== latest.site ? '（测量位置不同）':'') : '尚未测量这一项';
    ctx.charts.lineChart(chart,points,{unit:'cm',emptyText:'这段时间还没有测量记录',ariaLabel:'围度趋势图'});
  }
  draw();
  return ui.card({title:'围度趋势',children:[
    ui.segmented({options:measures.map(m=>({value:m.key,label:m.label})),value:key,onChange:v=>{key=v;draw();}}),
    ui.segmented({options:[{value:30,label:'30 天'},{value:90,label:'90 天'},{value:0,label:'全部'}],value:days,onChange:v=>{days=Number(v);draw();}}),
    summary,chart]});
}

async function renderMeasurements(host, ctx) {
  const {ui} = ctx;
  if (!document.getElementById('body-measure-style')) document.head.append(ui.el('style',{id:'body-measure-style'},`
    .body-measure-photo {display:block;max-width:100%;max-height:65vh;margin:auto;object-fit:contain}
    .body-measure-thumb {width:64px;height:64px;padding:0;border:0;border-radius:var(--radius-sm);overflow:hidden;display:block}
    .body-measure-thumb img {width:100%;height:100%;object-fit:cover}
  `));
  const rows = (await ctx.db.getAll(TABLE)).sort(chronological).reverse();
  // 路由渲染在离屏容器里完成后才搬上屏，host 之后已不在页面上；保存/删除后重走一次路由才能刷新屏幕
  const refresh = () => ctx.navigate(PATH,{replace:true});
  const editor = r => openEditor(ctx,r,rows,refresh);
  host.replaceChildren(ui.card({title:'围度手记',subtitle:'记录腰围、胸围或上臂，每次在同一位置量。',children:[
    ui.button({text:'记围度',onClick:()=>editor(null)})]}));
  host.append(trendCard(ctx,rows));
  host.append(ui.section({title:'测量记录',children:rows.length
    ? rows.map(row=>recordCard(ctx,row,()=>editor(row),refresh))
    : [ui.emptyState({title:'还没有围度记录',description:'量好一项，就可以记下第一条。',compact:true})]}));
}

export const measurementRoute = {path:PATH,title:'围度记录',backTo:'/body',render:renderMeasurements};
export function measurementEntry(ctx) {
  return ctx.ui.card({className:'gd-list-card',children:[ctx.ui.listItem({title:'围度记录',subtitle:'腰围、胸围与上臂的变化',chevron:true,onClick:()=>ctx.navigate(PATH)})]});
}
