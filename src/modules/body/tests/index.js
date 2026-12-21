/**
 * 身体与训练模块测试聚合入口：支持直接运行 `node --test apps/growth-desk/src/modules/body/tests/`
 * （给 node --test 传目录时只会执行这里，所以新增的测试文件都要在此引入）
 */
import './body.test.mjs';
import './measurements.test.mjs';
import './health-parse.test.mjs';
import './health-merge.test.mjs';
import './health-plan.test.mjs';
import './health-guide.test.mjs';
import './health-ui.test.mjs';
import './health-quick.test.mjs';
