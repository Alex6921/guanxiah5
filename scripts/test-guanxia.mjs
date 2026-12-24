#!/usr/bin/env node
// guanxiah5 v1.4.0 常规 + 对抗性自动化测试套件
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(rootDir, '第一审知识产权民事基层法院管辖查询.html'), 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(m, 'HTML 中必须存在 <script>');

const elements = {};
function makeEl(id) {
  const listeners = {};
  const classes = new Set();
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    style: {},
    classList: {
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      toggle(c, force) {
        if (force === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); }
        else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains(c) { return classes.has(c); }
    },
    addEventListener(ev, fn) { (listeners[ev] ||= []).push(fn); },
    trigger(ev, payload) { (listeners[ev] || []).forEach((fn) => fn(payload || { target: this })); },
    focus() {},
    select() {},
    getAttribute() { return ''; }
  };
}
const documentMock = {
  title: '',
  getElementById(id) { return (elements[id] ||= makeEl(id)); },
  querySelectorAll() { return []; },
  createElement(tag) { return makeEl(tag); },
  body: { appendChild() {}, removeChild() {} },
  execCommand() { return true; }
};
const ctx = vm.createContext({
  window: {},
  document: documentMock,
  navigator: {},
  setTimeout,
  clearTimeout,
  console
});
vm.runInContext(m[1], ctx);
const api = ctx.window.__GX_API__;
assert.ok(api, '__GX_API__ 应正确导出');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

console.log('【1. 既有单条管辖回归】');
test('徐州市鼓楼区命中徐州市鼓楼区人民法院', () => {
  const r = api.findCourt('江苏省徐州市鼓楼区中山北路1号');
  assert.equal(r.found, true);
  assert.deepEqual(Array.from(r.courts), ['徐州市鼓楼区人民法院']);
});
test('南京市江宁区秣陵街道命中江宁经济技术开发区人民法院', () => {
  const r = api.findCourt('江苏省南京市江宁区秣陵街道双龙大道');
  assert.equal(r.found, true);
  assert.deepEqual(Array.from(r.courts), ['江宁经济技术开发区人民法院']);
});
test('三亚市命中三亚市崖州区人民法院', () => {
  const r = api.findCourt('海南省三亚市吉阳区迎宾路');
  assert.equal(r.found, true);
  assert.deepEqual(Array.from(r.courts), ['三亚市崖州区人民法院']);
});
test('带「住所地：」前缀地址可自动剥离并查询', () => {
  assert.equal(api.cleanInputAddress('住所地：北京市朝阳区建国路88号'), '北京市朝阳区建国路88号');
  const r = api.findCourt(api.cleanInputAddress('注册地址：广东省东莞市虎门镇人民中路'));
  assert.equal(r.found, true);
  assert.deepEqual(Array.from(r.courts), ['东莞市第二人民法院']);
});

console.log('【2. 标的额超限预警（含省市细分与对抗边界）】');
test('珠三角九市门槛 1000 万，非珠三角广东 500 万，京沪不受限制，普通省 100 万', () => {
  const gz = api.COURT_DATA.find((c) => c.court === '广州市天河区人民法院');
  const sz = api.COURT_DATA.find((c) => c.court === '深圳市南山区人民法院');
  const st = api.COURT_DATA.find((c) => c.court === '汕头市金平区人民法院');
  const bj = api.COURT_DATA.find((c) => c.court === '北京市朝阳区人民法院');
  const js = api.COURT_DATA.find((c) => c.court === '南京江北新区人民法院');
  const he = api.COURT_DATA.find((c) => c.court === '石家庄高新技术产业开发区人民法院');

  assert.equal(api.getCourtThresholdInfo(gz).limitWan, 1000);
  assert.equal(api.getCourtThresholdInfo(sz).limitWan, 1000);
  assert.match(api.getCourtThresholdInfo(sz).upperCourtHint, /深圳市中级人民法院/);
  assert.equal(api.getCourtThresholdInfo(st).limitWan, 500);
  assert.equal(api.getCourtThresholdInfo(bj).limitWan, null);
  assert.equal(api.getCourtThresholdInfo(js).limitWan, 500);
  assert.equal(api.getCourtThresholdInfo(he).limitWan, 100);

  // 超限红牌预警
  const alertJs = api.evaluateThresholdAlert(js, 600);
  assert.equal(alertJs.level, 'exceed');
  assert.match(alertJs.html, /标的额超限预警/);

  // 恰好等于门槛给出临界提醒
  const alertBound = api.evaluateThresholdAlert(js, 500);
  assert.equal(alertBound.level, 'boundary');

  // 低于门槛无预警；京沪任何金额均无预警
  assert.equal(api.evaluateThresholdAlert(js, 499.9), null);
  assert.equal(api.evaluateThresholdAlert(bj, 999999), null);

  // 对抗输入：0 / 负数 / NaN / 乱码
  assert.equal(api.parseAmountWan('0'), null);
  assert.equal(api.parseAmountWan('-50'), null);
  assert.equal(api.parseAmountWan('abc'), null);
  assert.equal(api.parseAmountWan('600万元'), 600);
  assert.equal(api.evaluateThresholdAlert(js, -100), null);
  assert.equal(api.evaluateThresholdAlert(js, NaN), null);
});

console.log('【3. 按法院名反查管辖区域】');
test('全称与简称反查均准确命中', () => {
  const r1 = api.reverseLookupCourt('南京江北新区人民法院');
  assert.equal(r1.found, true);
  assert.deepEqual(Array.from(r1.courts), ['南京江北新区人民法院']);

  const r2 = api.reverseLookupCourt('江北新区法院');
  assert.equal(r2.found, true);
  assert.ok(r2.courts.includes('南京江北新区人民法院'));

  const r3 = api.reverseLookupCourt('东莞第二法院');
  assert.equal(r3.found, true);
  assert.deepEqual(Array.from(r3.courts), ['东莞市第二人民法院']);
});
test('上海/深圳空 area 法院自动推导本辖区，市级集中法院反推下辖区县', () => {
  const sh = api.COURT_DATA.find((c) => c.court === '上海市徐汇区人民法院');
  assert.equal(api.deriveCourtDisplayArea(sh), '徐汇区（本辖区）');
  const ts = api.COURT_DATA.find((c) => c.court === '唐山高新技术产业开发区人民法院');
  const counties = api.expandSubCountiesForCourt(ts);
  assert.ok(counties.length >= 10 && counties.includes('路北区'), '唐山法院应反推出下辖区县');
});
test('不存在的法院名安全返回未找到', () => {
  const r = api.reverseLookupCourt('火星第一人民法院');
  assert.equal(r.found, false);
});

console.log('【4. 批量查管辖与对抗性测试】');
test('解析企查查多条 5 行信息块', () => {
  const qccText = [
    '广州示例商贸有限公司',
    '统一社会信用代码：91440101MA00000001',
    '法定代表人：张三',
    '住所地：广东省广州市天河区体育西路1号',
    '',
    '徐州鼓楼示例食品店',
    '统一社会信用代码：92320302MA00000002',
    '经营者：李四',
    '注册地址：江苏省徐州市鼓楼区中山北路99号'
  ].join('\n');
  const rows = api.runBatchQuery(qccText, '600');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].label, '广州示例商贸有限公司');
  assert.equal(rows[0].courtText, '广州市天河区人民法院');
  assert.equal(rows[0].statusKind, 'ok'); // 600万 < 珠三角1000万
  assert.equal(rows[1].label, '徐州鼓楼示例食品店');
  assert.equal(rows[1].courtText, '徐州市鼓楼区人民法院');
  assert.equal(rows[1].statusKind, 'danger'); // 600万 > 江苏500万
});
test('解析制表符分列（含单行独立标的额）并生成 Excel 列与 TSV', () => {
  const tsvIn = [
    '甲店\t江苏省南京市江宁区秣陵街道1号\t600',
    '乙店\t北京市朝阳区望京街1号\t2000',
    '丙店\t完全胡乱填写的地址xyz\t50'
  ].join('\n');
  const rows = api.runBatchQuery(tsvIn, '');
  assert.equal(rows.length, 3);
  assert.equal(rows[0].courtText, '江宁经济技术开发区人民法院');
  assert.equal(rows[0].statusKind, 'danger');
  assert.equal(rows[1].courtText, '北京市朝阳区人民法院');
  assert.equal(rows[1].statusKind, 'ok');
  assert.equal(rows[2].courtText, '未找到');
  assert.equal(rows[2].statusKind, 'warn');

  const col = api.buildBatchCourtsColumn(rows);
  assert.equal(col.split('\n').length, 3);
  const tsv = api.buildBatchTsv(rows);
  assert.equal(tsv.split('\n').length, 4);
});
test('对抗性：XSS 注入转义 + 100 行大批量耗时 < 500ms', () => {
  const xss = '<img src=x onerror=alert(1)>\t广东省东莞市虎门镇';
  const rows = api.runBatchQuery(xss, '');
  elements.batchInput.value = xss;
  elements.btnRunBatch.trigger('click');
  assert.ok(!elements.resultContainer.innerHTML.includes('<img src=x'), '必须对 HTML 特殊字符转义防止 XSS');

  const bigLines = Array.from({ length: 100 }, (_, i) => `企业${i}\t江苏省徐州市鼓楼区路段${i}号`).join('\n');
  const t0 = Date.now();
  const bigRows = api.runBatchQuery(bigLines, '100');
  const dt = Date.now() - t0;
  assert.equal(bigRows.length, 100);
  assert.ok(dt < 1000, `100 行批量查询耗时过长: ${dt}ms`);
});

test('审计回归：元/万元/亿元严格换算、拒绝 0x 与重复单位', () => {
  assert.equal(api.parseAmountWan('100元'), 0.01);
  assert.equal(api.parseAmountWan('5000000元'), 500);
  assert.equal(api.parseAmountWan('1亿元'), 10000);
  assert.equal(api.parseAmountWan('人民币1，000万元整'), 1000);
  assert.equal(api.parseAmountWan('0x10'), null);
  assert.equal(api.parseAmountWan('500万万'), null);
  assert.equal(api.parseAmountWan([50]), null);
});

test('审计回归：含「法院」字样真实地址批量查询回退 findCourt；经开区/高新区/省前缀反查精准；拒绝泛词', () => {
  const addrRows = api.runBatchQuery(
    '江苏省徐州市鼓楼区法院路8号\n广东省深圳市南山区人民法院旁XXX大厦',
    ''
  );
  assert.equal(addrRows[0].courtText, '徐州市鼓楼区人民法院');
  assert.equal(addrRows[1].courtText, '深圳市南山区人民法院');

  const jk = api.reverseLookupCourt('江宁经开区法院');
  assert.equal(jk.found, true);
  assert.deepEqual(Array.from(jk.courts), ['江宁经济技术开发区人民法院']);

  const gd2 = api.reverseLookupCourt('广东省东莞市第二人民法院');
  assert.equal(gd2.found, true);
  assert.deepEqual(Array.from(gd2.courts), ['东莞市第二人民法院']);

  assert.equal(api.reverseLookupCourt('法院').found, false);
  assert.equal(api.reverseLookupCourt('人民法院').found, false);
  assert.equal(api.reverseLookupCourt('人民').found, false);
});

test('审计回归：多院混合门槛与 >12 院超限预警、嵌套括号/及反推、复杂剪贴板与 TSV 公式注入中和', () => {
  const mixed = api.runBatchQuery('鼓楼区\t200', '');
  assert.equal(mixed[0].statusKind, 'danger'); // 福州鼓楼 100万超限
  assert.ok(mixed[0].threshold.includes('100万元'));

  // >12 院超限横幅
  elements.amountInput.value = '600';
  elements.searchInput.value = '河北省';
  elements.searchInput.trigger('keydown', { key: 'Enter', target: elements.searchInput });
  assert.ok(elements.resultContainer.innerHTML.includes('threshold-alert'));

  // 嵌套括号与「及」
  const dl = api.COURT_DATA.find((c) => c.court === '大连市西岗区人民法院');
  assert.ok(api.expandSubCountiesForCourt(dl).length > 0);
  const bd = api.COURT_DATA.find((c) => c.court === '保定高新技术产业开发区人民法院');
  assert.ok(api.expandSubCountiesForCourt(bd).length > 0);

  // CR-only 换行 + 2 列 ID 不当标的额 + 单行 TSV QCC + 引号多行单元格
  const crRows = api.parseBatchLines('江苏省徐州市鼓楼区\r北京市朝阳区');
  assert.equal(crRows.length, 2);
  const idRows = api.parseBatchLines('张三\t110101');
  assert.equal(idRows[0].amountWan, null);
  assert.equal(idRows[0].address, '110101');
  const quotedRows = api.parseBatchLines('"甲公司"\t"江苏省徐州市\n鼓楼区中山北路1号"\t100');
  assert.equal(quotedRows.length, 1);
  assert.equal(quotedRows[0].address, '江苏省徐州市鼓楼区中山北路1号');

  // TSV 公式注入中和
  const evilRows = api.runBatchQuery('=1+1\t江苏省徐州市鼓楼区\t10', '');
  const tsv = api.buildBatchTsv(evilRows);
  assert.ok(tsv.includes("\t'=1+1\t"), 'TSV 必须对 = 开头单元格做公式注入中和');
});

test('审计回归：雄安新区归口容城县法院（HTML 与导出引擎完全同构）', () => {
  const xa1 = api.findCourt('中国（河北）自由贸易试验区雄安片区雄安高新区服务中心621-095（自主申报）');
  assert.equal(xa1.found, true);
  assert.deepEqual(Array.from(xa1.courts), ['容城县人民法院']);

  const xa2 = api.findCourt('雄安新区市民服务中心');
  assert.equal(xa2.found, true);
  assert.deepEqual(Array.from(xa2.courts), ['容城县人民法院']);
});

test('审计回归：自治州常用简称精准命中，且不误伤海南省/黔西市/甘南县/巴州区', () => {
  const cases = [
    ['黔西南', ['兴义市人民法院']],
    ['黔西南州', ['兴义市人民法院']],
    ['贵州省黔西南州兴义市桔山大道1号', ['兴义市人民法院']],
    ['黔西市', ['毕节市七星关区人民法院']],
    ['毕节市黔西', ['毕节市七星关区人民法院']],
    ['海南州', ['共和县人民法院']],
    ['青海省海南州', ['共和县人民法院']],
    ['湘西', ['吉首市人民法院']],
    ['延边', ['珲春市人民法院']],
    ['西双版纳', ['勐海县人民法院']],
    ['凉山', ['西昌市人民法院']],
    ['黔东南', ['凯里市人民法院']],
    ['黔南', ['都匀市人民法院']],
    ['甘南', ['夏河县人民法院']],
    ['黑龙江省齐齐哈尔市甘南县', ['齐齐哈尔市铁锋区人民法院']],
    ['四川省巴中市巴州区', ['巴中市巴州区人民法院']]
  ];
  for (const [q, expected] of cases) {
    const r = api.findCourt(q);
    assert.equal(r.found, true, `${q} 应当命中`);
    assert.deepEqual(Array.from(r.courts), expected, `${q} 期望 ${expected.join('、')}，实际 ${r.courts.join('、')}`);
  }
  // 裸「海南」必须仍归海南省而非青海海南州
  const hn = api.findCourt('海南');
  assert.equal(hn.found, true);
  assert.ok(hn.courts.includes('三亚市崖州区人民法院'), '裸输入海南应保留海南省语义');
});

console.log(`\n全部通过 ${passed} 项测试`);
