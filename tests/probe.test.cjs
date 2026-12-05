const {test} = require('node:test');
const assert = require('node:assert/strict');
const wps = require('../web/js/adapter.js');
const { createTestTool } = require('../web/core/tools.mjs');
const { createWpsTestSession } = require('../web/core/wps-test-session.mjs');
const { settings } = require('../web/core/config.mjs');

const selection = app => wps.selection(app, settings.maxSelectionCells);
function create(app, append, clock) {
  const tool = createTestTool(createWpsTestSession(app), append, clock);
  return { ...tool, preview: tool.getPreview };
}
function fixture() {
  const cell = {Value2:null, Formula:'', ClearContents(){this.Value2=null;this.Formula='';}};
  const sheet = {Name:'Sheet1', Range(address){assert.equal(address,'A1');return cell;}};
  const book = {Name:'测试工作簿1',Path:'',ActiveSheet:sheet};
  const app = {ActiveWorkbook:{Name:'用户真实文件.xlsx'},ActiveSheet:{Name:'工程量'},Workbooks:{Add(){app.ActiveWorkbook=book;app.ActiveSheet=sheet;return book;}}};
  const journal=[];const probe=create(app,r=>journal.push({...r}));
  return {cell,sheet,book,app,journal,probe};
}
test('未新建专用测试工作簿时禁止写入',()=>{const f=fixture();assert.throws(()=>f.probe.preview(),/先通过/);assert.equal(f.cell.Value2,null);});
test('确认、快照、写入、读回验证，计划不得重复执行',()=>{const f=fixture();f.probe.create();const p=f.probe.preview();const r=f.probe.execute(p.id,true);assert.equal(r.result,'verified');assert.equal(f.cell.Value2,p.after);assert.deepEqual(f.journal.map(r=>r.result),['prepared','verified']);assert.throws(()=>f.probe.execute(p.id,true),/确认/);});
test('取消或伪造确认不会修改单元格',()=>{for(const mode of ['cancel','forged']){const f=fixture();f.probe.create();const p=f.probe.preview();assert.throws(()=>f.probe.execute(mode==='forged'?'bad':p.id,mode!=='cancel'));assert.equal(f.cell.Value2,null);}});
test('切换真实工作簿、重命名、保存、切换工作表均拒绝执行',()=>{for(const mutation of [f=>f.app.ActiveWorkbook={Name:'真实文件.xlsx'},f=>f.book.Name='改名',f=>f.book.Path='D:/真实文件',f=>f.app.ActiveSheet={Name:'Sheet2'}]){const f=fixture();f.probe.create();const p=f.probe.preview();mutation(f);assert.throws(()=>f.probe.execute(p.id,true),/切换/);assert.equal(f.cell.Value2,null);}});
test('现有公式即使显示空白也不能覆盖',()=>{const f=fixture();f.probe.create();f.cell.Formula='=""';assert.throws(()=>f.probe.preview(),/拒绝覆盖/);});
test('预览后单元格变化则拒绝覆盖',()=>{const f=fixture();f.probe.create();const p=f.probe.preview();f.cell.Value2=42;assert.throws(()=>f.probe.execute(p.id,true),/发生变化/);assert.equal(f.cell.Value2,42);});
test('日志存储失败则禁止写入',()=>{const f=fixture();const p=create(f.app,()=>{throw Error('quota');});p.create();const plan=p.preview();assert.throws(()=>p.execute(plan.id,true),/quota/);assert.equal(f.cell.Value2,null);});
test('读回未知内容时保留原样并提示人工核对', () => {
  const f = fixture();
  f.probe.create();
  let value = null;
  Object.defineProperty(f.cell, 'Value2', { get() { return value; }, set() { value = '其他内容'; } });
  const plan = f.probe.preview();
  assert.throws(() => f.probe.execute(plan.id, true), /人工核对/);
  assert.equal(value, '其他内容');
  assert.equal(f.journal.at(-1).result, 'recovery-failed');
});
test('最终日志失败时只恢复属于本次写入的文本', () => {
  const f = fixture();
  const tool = create(f.app, record => {
    if (record.result === 'verified') throw Error('journal full');
    f.journal.push(record);
  });
  tool.create();
  const plan = tool.preview();
  assert.throws(() => tool.execute(plan.id, true), /rolled-back/);
  assert.equal(f.cell.Value2, null);
  assert.equal(f.journal.at(-1).result, 'rolled-back');
});
test('写入了一部分且恢复失败时明确报告', () => {
  const f = fixture();
  f.probe.create();
  let value = null;
  Object.defineProperty(f.cell, 'Value2', { get() { return value; }, set(v) { value = v; throw Error('write error'); } });
  f.cell.ClearContents = () => { throw Error('restore error'); };
  const plan = f.probe.preview();
  assert.throws(() => f.probe.execute(plan.id, true), /recovery-failed.*restore error/);
  assert.equal(f.journal.at(-1).result, 'recovery-failed');
});
test('日志保存期间目标变化时停止且不删除新内容', () => {
  const f = fixture();
  const tool = create(f.app, record => {
    if (record.result === 'prepared') f.cell.Value2 = '后来录入';
    f.journal.push(record);
  });
  tool.create();
  const plan = tool.preview();
  assert.throws(() => tool.execute(plan.id, true), /已发生变化/);
  assert.equal(f.cell.Value2, '后来录入');
  assert.equal(f.journal.at(-1).result, 'aborted');
});
test('取消与超时均使预览失效', () => {
  const f = fixture();
  let now = 10_000;
  const tool = create(f.app, () => {}, () => now);
  tool.create();
  const canceled = tool.preview();
  tool.cancel();
  assert.throws(() => tool.execute(canceled.id, true), /确认/);
  const expired = tool.preview();
  now += settings.confirmationLifetimeMs + 1;
  assert.throws(() => tool.execute(expired.id, true), /已过期/);
  assert.equal(f.cell.Value2, null);
});
test('大选区在读取值之前被拒绝',()=>{let reads=0;const app={ActiveWorkbook:{Name:'T'},ActiveSheet:{Name:'S'},Version:'12',Selection:{Areas:{Count:1},Rows:{Count:10000},Columns:{Count:10},Cells:{Item(){reads++;}}}};assert.throws(()=>selection(app),/200/);assert.equal(reads,0);});
test('多选区被拒绝',()=>{const app={ActiveWorkbook:{Name:'T'},ActiveSheet:{Name:'S'},Selection:{Areas:{Count:2}}};assert.throws(()=>selection(app),/连续/);});
test('连续选区按行读取并带有上下文',()=>{const app={ActiveWorkbook:{Name:'T'},ActiveSheet:{Name:'S'},Version:'12',Selection:{Areas:{Count:1},Rows:{Count:2},Columns:{Count:3},Address(){return '$A$1:$C$2';},Cells:{Item(r,c){return {Value2:r*10+c};}}}};const info=selection(app);assert.deepEqual(info.values,[[11,12,13],[21,22,23]]);assert.equal(info.range,'$A$1:$C$2');});
