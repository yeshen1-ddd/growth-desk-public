// 仅操作本仓库内 gym/ 的生成物；先在 dist/ 完成构建及补丁预检。
import { fileURLToPath } from 'node:url';
import { build } from '../gym-src/opengym/frontend/node_modules/vite/dist/node/index.js';
import { copyFreshGym, applyGymPatches, DEFAULT_GYM_DIR } from './patch-gym.mjs';
import { build as generatePlan } from './build-gym-plan.mjs';
const root = fileURLToPath(new URL('../gym-src/opengym/frontend/', import.meta.url));
const dist = fileURLToPath(new URL('../gym-src/opengym/frontend/dist/', import.meta.url));
for (const key of Object.keys(process.env)) if (key.startsWith('VITE_')) delete process.env[key];
process.env.VITE_DEMO = '1';
await build({ root, envFile: false, logLevel: 'error', build: { outDir: dist } });
applyGymPatches(dist);
await generatePlan(dist);
copyFreshGym(dist, DEFAULT_GYM_DIR);
console.log('公开版训练已生成：gym/');
