import assert from 'node:assert/strict';
import test from 'node:test';
import { cardGroup } from '../index.js';
import './bento.test.mjs';
import './plan-card.test.mjs';

test('今日卡优先使用模块显式分组', () => {
  assert.equal(cardGroup({ group: 'later' }, 'career', true), 'later');
});
test('仅进行中的专注、到期决策与到期跟进进入现在处理', () => {
  for (const id of ['growth-active-focus', 'growth-due-decisions']) {
    assert.equal(cardGroup({ id }, 'growth'), 'now');
  }
  assert.equal(cardGroup({ id: 'growth-today-starter' }, 'growth'), 'today');
  assert.equal(cardGroup({}, 'career', true), 'now');
  assert.equal(cardGroup({}, 'career', false), 'today');
  assert.equal(cardGroup({ group: '未知' }, 'diet'), 'today');
});
