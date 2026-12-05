const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.resolve(__dirname, '../web/taskpane.html'), 'utf8');
const panel = fs.readFileSync(path.resolve(__dirname, '../web/panel.mjs'), 'utf8');

const sections = ['home', 'formulas', 'navigation', 'data', 'compare', 'format', 'assistant', 'log', 'settings'];

test('任务窗格包含任务书建议的八个分区及首页', () => {
  for (const name of sections) {
    assert.ok(html.includes(`id="page-${name}"`), `缺少分区 page-${name}`);
  }
  // 未实现功能要明确标注，而不是假装可用。
  for (const name of ['data', 'compare', 'format']) {
    assert.match(html, new RegExp(`id="page-${name}"[\\s\\S]*?尚未实现`), `${name} 缺少“尚未实现”标注`);
  }
});

test('首页卡片与分区导航一一对应且都落在已知分区', () => {
  const navs = [...html.matchAll(/data-nav="([a-z-]+)"/g)].map(m => m[1]);
  assert.ok(navs.length >= 8, '首页卡片数量不足');
  for (const name of navs) assert.ok(sections.includes(name), `未知导航目标 ${name}`);
  assert.ok(navs.includes('assistant'), '首页缺少 AI 助手入口');
});

test('当前表格默认折叠并且范围默认为当前 Sheet', () => {
  const card = html.match(/<details id="context-card"([^>]*)>([\s\S]*?)<\/details>/);
  assert.ok(card);
  assert.doesNotMatch(card[1], /\bopen\b/);
  assert.match(card[2], /id="read-sheet"[^>]*aria-pressed="true"[^>]*>当前 Sheet/);
  assert.match(card[2], /id="read-workbook"[^>]*>当前工作簿/);
  assert.match(card[2], /id="read"[^>]*>当前选区/);
  assert.doesNotMatch(card[2], /200/);
});

test('面板脚本定义所有分区并接线导航与关键操作', () => {
  for (const name of sections) {
    assert.ok(panel.includes(`'${name}'`), `面板 sections 缺少 ${name}`);
  }
  assert.ok(panel.includes('[data-nav]'), '面板缺少首页卡片导航接线');
  assert.ok(panel.includes('nav-home'), '面板缺少返回首页接线');
  for (const id of ['ai-send', 'ai-plan-execute', 'create', 'copy-log', 'ai-save-config', 'read', 'refresh']) {
    assert.ok(panel.includes(`element('${id}')`), `面板未接线 ${id}`);
  }
  assert.ok(panel.includes('goto-range') && panel.includes('goto-first') && panel.includes('goto-last-cell'), '面板未接线定位命令');
});
