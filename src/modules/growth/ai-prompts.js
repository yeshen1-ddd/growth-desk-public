/**
 * 成长模块 AI 提示词构造工具（纯函数，无 DOM 依赖）
 * 1. 决策日志「让反方挑刺」提示词（发给 Gemini 反方，只复制无需粘贴回填）
 * 2. 阶段复盘材料整理 + 提示词（发给 ChatGPT「成长中枢」，支持纯文本回复存档）
 */

/**
 * 生成给 Gemini「反方」挑刺用的提示词
 * @param {{
 *   code?: string,
 *   topic?: string,
 *   optionsText: string,
 *   leaning: string,
 *   reason: string,
 *   dueDate: string,
 * }} decision
 * @returns {string}
 */
export function buildDevilAdvocatePrompt(decision) {
  const codePart = decision?.code ? `${decision.code} ` : '';
  const topicPart = decision?.topic ? `（${decision.topic}）` : '';

  return [
    '请扮演一位冷静、客观、犀利的「反方审视者」，帮我对下面这个决定挑刺。不要顺着我的倾向说安慰话，重点指出我可能忽略的盲区与脆弱假设。',
    '',
    `【决策编号】${codePart}${topicPart}`.trim(),
    `【备选选项】${decision?.optionsText || '未填'}`,
    `【我目前的倾向】${decision?.leaning || '未填'}`,
    `【我给出的理由】${decision?.reason || '未填'}`,
    `【截止日期】${decision?.dueDate || '未填'}`,
    '',
    '请按以下 4 点直接给出反方意见：',
    '1. 隐含假设检查：我给出的理由里，有哪些其实是未经验证的主观假设、逃避心理或幸存者偏差？',
    '2. 事前验尸（Pre-mortem）：假设半年后证明我选错并后悔了，最可能是什么原因导致的？这个最坏结果我能否承受？',
    '3. 被低估的替代项：我没选的另一个选项（或是否存在被我忽略的第三种折中方案）有什么真实优势？',
    '4. 最小验证动作：在截止日期前，我可以花 15～30 分钟做哪一件低成本小事，拿到真实信息来验证我的理由是否成立？',
  ].join('\n');
}

function formatRateText(completed, total, rate) {
  if (!total || rate === null) return '暂无记录（0 次）';
  return `${rate}%（${completed}/${total} 次）`;
}

/** 从已归档材料中读取该节；旧版标题没有编号，保留兼容。 */
export function extractPlanSectionFromMaterial(materialText) {
  if (typeof materialText !== 'string') return '';
  const section = materialText.split(/^## (?:七、)?计划与达成\r?\n/m, 2)[1];
  return section?.split(/\n(?:## |---)/, 1)[0].trim() || '';
}

/**
 * 将阶段汇总数据整理为可直接复制给 ChatGPT「成长中枢」的复盘材料 + 提示词
 * @param {ReturnType<import('./logic.js').buildFullReviewSummary>} summary
 * @returns {string}
 */
export function buildReviewMaterialText(summary, planSection = '') {
  const { periodStart, periodEnd, days, focus, decisions, notes, crossModule } = summary;
  const resolvedPlanSection =
    typeof planSection === 'string' && planSection.trim()
      ? planSection.trim()
      : summary?.planSection?.trim() || '';

  const lines = [
    '下面是我在「成长台」记录的本阶段真实数据汇总，请结合我在「成长中枢」的背景与节奏，帮我做一次温和但诚实的阶段复盘对话：',
    '',
    `## 一、复盘周期`,
    `- 时间范围：${periodStart} 至 ${periodEnd}（共 ${days} 天）`,
    '',
    `## 二、启动与专注（克服启动阻力）`,
  ];

  if (!focus.hasData) {
    lines.push('- 专注记录：暂无记录（按分类时长汇总：缺少专注记录）');
  } else {
    lines.push(`- 专注次数与总时长：共 ${focus.totalSessions} 次，累计 ${focus.totalMinutes} 分钟`);
    lines.push(`- 按分类时长汇总：${focus.categoryBreakdownText || '缺少分类时长记录'}`);
    lines.push(
      `- 启动后完成率：${formatRateText(focus.completedSessions, focus.feedbackCount, focus.completionRate)}，待反馈 ${focus.pendingCount} 次`
    );
    lines.push(
      `- 第一步颗粒度对比：`,
      `  - 第一步 ≤ 20 字：${formatRateText(focus.shortStep.completed, focus.shortStep.total, focus.shortStep.rate)}`,
      `  - 第一步 > 20 字：${formatRateText(focus.longStep.completed, focus.longStep.total, focus.longStep.rate)}`
    );
    const distWords =
      focus.topDistractions.length > 0
        ? `（高频分心词：${focus.topDistractions.map((d) => `${d.word}×${d.count}`).join('、')}）`
        : '';
    lines.push(`- 分心记录：共 ${focus.totalDistractions} 次${distWords}`);

    if (focus.blockerNotes.length > 0) {
      lines.push('- 结束反馈摘录（完成了吗 / 卡在哪）：');
      for (const item of focus.blockerNotes.slice(0, 8)) {
        const tag = item.completed ? '已完成' : '未完成';
        lines.push(`  - [${item.date}｜${tag}] ${item.mainTask} → ${item.note}`);
      }
    }
  }

  lines.push('', '## 三、独立思考与决策日志');
  if (decisions.tableEmpty || !decisions.hasData) {
    lines.push('- 决策记录：暂无记录');
  } else {
    lines.push(
      `- 期内新建决策：${decisions.createdCount} 条｜已回填：${decisions.reviewedCount} 条｜到期未回填：${decisions.dueUnreviewedCount} 条`
    );
    if (decisions.reviewedCount > 0) {
      const vc = decisions.validityCounts;
      lines.push(
        `- 当初理由成立率：${decisions.validityRate}%（成立 ${vc['成立']} / 部分成立 ${vc['部分成立']} / 不成立 ${vc['不成立']}）`
      );
      for (const d of decisions.reviewedItems.slice(0, 5)) {
        lines.push(
          `  - [${d.code || '决策'}] 倾向「${d.leaning}」→ 最终选「${d.finalChoice}」｜结果：${d.actualResult}（理由：${d.reasonValidity}）`
        );
      }
    } else {
      lines.push('- 当初理由成立率：暂无已回填决策');
    }
  }

  lines.push('', '## 四、随手记');
  if (!notes.hasData) {
    lines.push('- 随手记：暂无记录');
  } else {
    lines.push(
      `- 数量与分布：共 ${notes.total} 条（学到的 ${notes.byTag['学到的']} · 灵感 ${notes.byTag['灵感']} · 卡点 ${notes.byTag['卡点']} · 未分类 ${notes.byTag['未分类']}）`
    );
    for (const n of notes.items.slice(0, 10)) {
      const tagPrefix = n.tag ? `[${n.tag}] ` : '';
      lines.push(`  - ${tagPrefix}${n.content}`);
    }
  }

  lines.push(
    '',
    '## 五、跨模块状态联动（饮食 / 身体 / 求职）',
    `- 蛋白达标天数：${crossModule.diet.displayText}`,
    `- 身体记录体重变化：${crossModule.weight.displayText}`,
    `- openGym 体重周平均与变化量：${summary.gymWeight}`,
    `- 训练次数：${crossModule.training.displayText}`,
    `- 求职投递与进面：${crossModule.career.displayText}`,
    '',
    '## 六、本期小红书',
    summary.sideText,
    ...(resolvedPlanSection ? ['', '## 七、计划与达成', resolvedPlanSection] : []),
    '',
    '---',
    '请帮我从以下 4 个角度做复盘分析（语气平实直接，不要布置每日打卡任务）：',
    '1. 从「第一步字数对比、分心词、卡点反馈」看，我这一阶段真正的启动阻力在哪里？怎么把下一步拆得更容易开始？',
    '2. 从「决策日志与回填结果」看，我的判断理由有哪些认知偏差或值得保留的思考习惯？',
    '3. 结合饮食蛋白、体重、训练与求职进度，我的身体精力与行动产出之间有什么值得注意的关联？',
    '4. 面向下一个周期，只给我 1～2 条最轻量、可随手执行的微调建议。'
  );

  return lines.join('\n');
}
