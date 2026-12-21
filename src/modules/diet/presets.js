// 通用食品的近似参考量，不是某品牌的实测值。熟重与生重不混用。
import { makeFood } from './logic.js';

const items = [
  // 名称、每份可食克数、每百克蛋白质、千卡、碳水、脂肪
  ['水煮鸡蛋',50,12.6,155,1.1,10.6], ['熟鸡胸肉（去皮）',100,31,165,0,3.6],
  ['熟鸡腿肉（去皮）',100,26,179,0,8.2], ['熟瘦牛肉',100,28,190,0,8],
  ['水煮虾仁',80,24,99,0.2,0.3], ['北豆腐',100,12,116,3,6.5],
  ['全脂牛奶',250,3.2,61,4.8,3.3], ['原味无糖酸奶',150,3.5,61,4.7,3.3],
  ['白米饭（熟）',150,2.6,116,25.9,0.3], ['清水面条（熟）',180,4,110,23,0.5],
  ['原味燕麦片（干）',40,13,379,68,6.5], ['蒸红薯',150,1.4,86,20,0.1],
  ['乳清蛋白粉',30,75,400,12,6], ['蒸土豆',150,2,87,20,0.1],
  ['甜玉米粒（熟）',100,3.4,96,21,1.5], ['原味馒头',80,7,223,47,1.1],
  ['全麦面包',35,12,247,42,3.4], ['原味无糖豆浆',250,3,33,1.5,1.7],
  ['嫩豆腐',100,5,55,2,3], ['毛豆仁（熟）',80,12,121,9,5.2],
  ['熟猪里脊',100,26,143,0,3.5], ['熟三文鱼',100,22,206,0,12],
  ['蒸鳕鱼',100,23,105,0,0.9], ['西兰花（水煮）',100,2.4,35,7.2,0.4],
  ['番茄',150,0.9,18,3.9,0.2], ['黄瓜',150,0.7,15,3.6,0.1],
  ['香蕉（去皮）',100,1.1,89,23,0.3], ['苹果',150,0.3,52,14,0.2],
  ['原味杏仁',15,21,579,22,50], ['花生酱',15,25,588,20,50]
];

export function presetFoods(createdAt) {
  return items.map(([name, servingGrams, protein, kcal, carbs, fat], i) =>
    makeFood({name, servingGrams, basis:'100g', protein, kcal, carbs, fat,
      spice:'不辣', note:'参考值，按包装修改'}, {id:'diet-ref-' + (i + 1), createdAt}));
}

// 固定编号 + 初始化标记：用户删除的预置食品不会在下次打开时复活。
export async function ensureFoods(ctx) {
  if (await ctx.settings.get('diet.seeded.v1', false)) return;
  const rows = await ctx.db.getAll('foods');
  const existing = new Set(rows.map(row => row.id));
  const names = new Set(rows.map(row=>row.name));
  const missing = presetFoods(ctx.date.nowISO()).filter(row => !existing.has(row.id) && !names.has(row.name));
  if (missing.length) await ctx.db.putMany('foods', missing);
  await ctx.settings.set('diet.seeded.v1', true);
}
