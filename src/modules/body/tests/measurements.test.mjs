import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanMeasurement, measurementTrend, photoDimensions } from '../measurement-data.js';
test('趋势：含起止日，忽略缺项，范围外上次测量仍可比较', () => {
  const rows = [['2026-09-01',88],['2026-10-02',80],['2026-12-01',78.2],['2026-12-29',null],['2026-12-30',77.9]].map(([date,waist])=>({date,waist}));
  for (const [days,count] of [[30,2],[90,3],[0,4]]) {
    const result = measurementTrend(rows,'waist',days,'2026-12-30');
    assert.equal(result.points.length,count);
    assert.equal(result.latest.value,77.9);
    assert.equal(result.change,-0.3);
  }
  assert.equal(measurementTrend(rows,'chest',0,'2026-12-30').change,null);
  assert.equal(measurementTrend(rows,'waist',30,'2026-10-02').change,-8);
});
const clean = (values) => cleanMeasurement({ date: '2026-06-01', ...values });
test('围度校验：允许部分填写，清理位置，拒绝空项、无效日期、越界或超精度', () => {
  assert.equal(clean({ waist: '75.1', waistSite: ' 左侧标记 ' }).waistSite, '左侧标记');
  assert.equal(clean({ chest: '90' }).waist, null);
  for (const data of [{}, { arm: 30 }, { waist: 70, waistSite: '  ' }, { chest: 0 }, { arm: 999, armSite:'自定' }, { chest: '89.12' }, { date:'2026-02-30', chest:80 }]) assert.throws(() => clean(data));
});
test('照片尺寸：横向、纵向、极窄、小图不放大', () => {
  for (const [w,h,ew,eh] of [[2000,1000,1080,540],[1000,2000,540,1080],[1,6000,1,1080],[300,200,300,200]]) assert.deepEqual(photoDimensions(w,h), [ew,eh]);
  assert.throws(() => photoDimensions(0,20));
});
test('围度页：删除后重走路由刷新屏幕（离屏渲染的 host 已不在页面上）', async () => {
  const oldDoc = globalThis.document;
  globalThis.document = { getElementById: () => true, head: { append() {} } };
  try {
    const { measurementRoute } = await import('../measurements.js');
    const buttons = [];
    const ui = new Proxy({}, { get: (_t, name) => (...args) => {
      if (name === 'button') buttons.push(args[0]);
      if (name === 'confirmDialog') return Promise.resolve(true);
      return { name, args };
    } });
    const deleted = [], navigated = [];
    const ctx = {
      ui, charts: ui, toast() {}, date: { todayKey: () => '2032-03-07' },
      db: { getAll: async () => [{ id: 'm1', date: '2032-03-01', waist: 77.2 }], delete: async (t, id) => { deleted.push([t, id]); } },
      navigate: (path, opts) => navigated.push([path, opts]),
    };
    await measurementRoute.render({ replaceChildren() {}, append() {} }, ctx);
    await buttons.find(b => b.text === '删除').onClick();
    assert.deepEqual(deleted, [['measurements', 'm1']]);
    assert.deepEqual(navigated, [['/body/measurements', { replace: true }]]);
  } finally { globalThis.document = oldDoc; }
});
test('任务76：围度照片通过 onload 解码压缩（避开 iOS blob HEIC 的 decode EncodingError）、释放画布内存，解码失败给中文提示并允许无图保存', async () => {
  const { compressPhoto, measurementPhotoError } = await import('../measurements.js');
  assert.match(measurementPhotoError({ name: 'IMG_1024.HEIC', type: '' }), /HEIC.*照片图库.*直接保存围度/);
  assert.match(measurementPhotoError({ name: 'bad.jpg', type: 'image/jpeg' }), /JPG\/PNG.*直接保存围度/);

  const prevDoc = globalThis.document;
  const prevImg = globalThis.Image;
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  const revoked = [];
  let createdCanvas = null;
  let failLoad = false;

  URL.createObjectURL = () => 'blob:https://growth.local/test-heic';
  URL.revokeObjectURL = (u) => revoked.push(u);
  globalThis.Image = class FakeIosImage {
    decode() {
      // 模拟 iOS Safari 对 blob: HEIC 直接调 decode() 抛 EncodingError
      return Promise.reject(new Error('EncodingError: The source image cannot be decoded.'));
    }
    set src(_u) {
      this.naturalWidth = 2160;
      this.naturalHeight = 1080;
      queueMicrotask(() => (failLoad ? this.onerror?.() : this.onload?.()));
    }
  };
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      createdCanvas = {
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: '', fillRect() {}, drawImage() {} }),
        toDataURL: (mime, q) => {
          assert.equal(mime, 'image/jpeg');
          assert.equal(q, 0.7);
          assert.equal(createdCanvas.width, 1080);
          assert.equal(createdCanvas.height, 540);
          return 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
        },
      };
      return createdCanvas;
    },
  };

  try {
    const jpeg = await compressPhoto({ name: 'waist.HEIC', type: 'image/heic' });
    assert.equal(jpeg, 'data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    assert.equal(createdCanvas.width, 0, '导出后应释放画布宽度内存');
    assert.equal(createdCanvas.height, 0, '导出后应释放画布高度内存');
    assert.deepEqual(revoked, ['blob:https://growth.local/test-heic']);

    failLoad = true;
    await assert.rejects(compressPhoto({ name: 'corrupt.HEIC', type: 'image/heic' }), /无法解码图片/);
    assert.equal(revoked.length, 2, '解码失败也必须释放 ObjectURL');
  } finally {
    globalThis.document = prevDoc;
    globalThis.Image = prevImg;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  }
});
