#!/usr/bin/env node
// 从 第一审知识产权民事基层法院管辖查询.html 抽取零依赖、精简压缩的离线管辖引擎 jurisdiction.js
// 供企查查/启信宝扩展直接引用，确保管辖数据与主网页 100% 同源同步。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const htmlPath = path.join(rootDir, '第一审知识产权民事基层法院管辖查询.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) throw new Error('未在 HTML 中找到 <script> 块');
const scriptSrc = m[1];

// 截取匹配引擎函数段（从 BINGTUAN 到 findCourt 结束）与阈值/反查函数段
const engineStart = scriptSrc.indexOf('const BINGTUAN =');
const engineEnd = scriptSrc.indexOf('const CITY_SUFFIX_MAP =');
if (engineStart < 0 || engineEnd < 0) throw new Error('未能定位匹配引擎源码区间');
const engineCode = scriptSrc.slice(engineStart, engineEnd);

// 在沙箱中执行 HTML 脚本提取数据结构（不含任何外部依赖）
function makeDummyEl() {
  return {
    value: '',
    textContent: '',
    innerHTML: '',
    style: {},
    disabled: false,
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    focus() {},
    select() {},
    getAttribute() { return ''; },
    querySelectorAll() { return []; }
  };
}
const ctx = vm.createContext({
  window: {},
  document: {
    title: '',
    getElementById() { return makeDummyEl(); },
    querySelectorAll() { return []; },
    createElement() { return makeDummyEl(); },
    body: { appendChild() {}, removeChild() {} },
    execCommand() { return true; }
  },
  navigator: {},
  setTimeout,
  clearTimeout,
  console
});
vm.runInContext(
  scriptSrc + '\nwindow.__EXPORT__ = { APP_VERSION, COURT_DATA, REGION_MAP, PROVINCES, CITY_PROV_MAP, CITY_SUFFIX_MAP, ID_PROV, ID_CITY, SPECIAL_NOTES };',
  ctx
);
const { APP_VERSION, COURT_DATA, REGION_MAP, PROVINCES, CITY_PROV_MAP, CITY_SUFFIX_MAP, ID_PROV, ID_CITY, SPECIAL_NOTES } = ctx.window.__EXPORT__;

// 压缩 REGION_MAP：去掉未使用的 provinceShort / cityShort，并将 [province, city] 去重为索引表（493KB → ~69KB）
const pcList = [];
const pcIndex = new Map();
const packedMap = {};
for (const [county, entries] of Object.entries(REGION_MAP)) {
  packedMap[county] = entries.map((e) => {
    const key = `${e.province}\u0000${e.city}`;
    let idx = pcIndex.get(key);
    if (idx === undefined) {
      idx = pcList.length;
      pcList.push([e.province, e.city]);
      pcIndex.set(key, idx);
    }
    return idx;
  });
}

// 精简 SPECIAL_NOTES 为纯文本提示（方便在扩展的 tooltip/卡片里安全展示，无需 innerHTML）
const plainSpecialNotes = {};
for (const [court, htmlNote] of Object.entries(SPECIAL_NOTES)) {
  plainSpecialNotes[court] = String(htmlNote)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
}

const outCode = `// 自动生成自 guanxiah5 (${APP_VERSION}) — 第一审知识产权民事基层法院离线管辖查询引擎
// 请勿手改数据段；更新管辖数据时在 guanxiah5 运行 node scripts/export-shared-engine.mjs 同步。
(function (root) {
  'use strict';

  const VERSION = ${JSON.stringify(APP_VERSION)};
  const COURT_DATA = ${JSON.stringify(COURT_DATA)};
  const PROVINCES = ${JSON.stringify(PROVINCES)};
  const CITY_PROV_MAP = ${JSON.stringify(CITY_PROV_MAP)};
  const CITY_SUFFIX_MAP = ${JSON.stringify(CITY_SUFFIX_MAP)};
  const ID_PROV = ${JSON.stringify(ID_PROV)};
  const ID_CITY = ${JSON.stringify(ID_CITY)};
  const SPECIAL_NOTES_TEXT = ${JSON.stringify(plainSpecialNotes)};
  const _PC = ${JSON.stringify(pcList)};
  const _RM_PACKED = ${JSON.stringify(packedMap)};

  const REGION_MAP = {};
  (function unpackRegionMap() {
    const keys = Object.keys(_RM_PACKED);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const idxs = _RM_PACKED[k];
      const arr = new Array(idxs.length);
      for (let j = 0; j < idxs.length; j++) {
        const pair = _PC[idxs[j]];
        arr[j] = { province: pair[0], city: pair[1] };
      }
      REGION_MAP[k] = arr;
    }
  })();

  const THRESHOLD_BY_PROVINCE = (function () {
    const m = {};
    for (let i = 0; i < COURT_DATA.length; i++) {
      const c = COURT_DATA[i];
      if (c.threshold && !m[c.province]) m[c.province] = c.threshold;
    }
    return m;
  })();

  ${engineCode}

  const GD_PRD_CITIES = ['广州', '深圳', '佛山', '东莞', '中山', '珠海', '横琴', '惠州', '肇庆', '江门'];

  function cleanInputAddress(raw) {
    return String(raw == null ? '' : raw)
      .trim()
      .replace(/^(?:注册地址|住所地|住所|经营场所|企业地址|联系地址|地址)\\s*[：:]\\s*/, '')
      .trim();
  }

  function getCourtThresholdInfo(courtObj) {
    if (!courtObj) return { limitWan: null, label: '', upperCourtHint: '所在地中级人民法院（知识产权法庭）' };
    const prov = courtObj.province || '';
    const rawThreshold = THRESHOLD_BY_PROVINCE[prov] || courtObj.threshold || '';
    if (prov === '北京市' || prov === '上海市' || rawThreshold.indexOf('不受') >= 0) {
      return {
        limitWan: null,
        label: '不受诉讼标的额限制',
        upperCourtHint: prov === '北京市' ? '北京知识产权法院' : (prov === '上海市' ? '上海知识产权法院' : '上级中级人民法院')
      };
    }
    if (prov === '广东省') {
      const hay = (courtObj.court || '') + (courtObj.area || '');
      const isPrd = GD_PRD_CITIES.some(function (c) { return hay.indexOf(c) >= 0; });
      const isSz = hay.indexOf('深圳') >= 0;
      return {
        limitWan: isPrd ? 1000 : 500,
        label: isPrd ? '1000万元以下（珠三角九市）' : '500万元以下（广东非珠三角）',
        upperCourtHint: isSz ? '深圳市中级人民法院（深圳知识产权法庭）' : '相应中级人民法院或广州知识产权法院'
      };
    }
    const m = rawThreshold.match(/(\\d+)\\s*万元/);
    const limitWan = m ? Number(m[1]) : null;
    return {
      limitWan: limitWan,
      label: rawThreshold || (limitWan ? limitWan + '万元以下' : ''),
      upperCourtHint: prov === '海南省' ? '海南自由贸易港知识产权法院' : '所在地中级人民法院（知识产权法庭）'
    };
  }

  function deriveCourtDisplayArea(courtObj) {
    if (!courtObj) return '本辖区';
    if (courtObj.area && courtObj.area !== '各自辖区') return courtObj.area;
    const m = (courtObj.court || '').match(/(?:上海市|广州市|深圳市|深圳)([^人民]+?)(?:人民)?法院/);
    return m && m[1] ? m[1] + '（本辖区）' : '本辖区';
  }

  function lookupAddress(rawAddress) {
    const addr = cleanInputAddress(rawAddress);
    if (!addr || addr === '未找到' || addr.length < 2) {
      return { found: false, unique: false, courts: [], court: '', threshold: '', area: '', note: '', hint: '地址不足，无法判断管辖' };
    }
    // 防原型链键名误命中（如 "toString..."）
    if (/^(?:toString|valueOf|constructor|__proto__|hasOwnProperty)/i.test(addr)) {
      return { found: false, unique: false, courts: [], court: '', threshold: '', area: '', note: '', hint: '未匹配到管辖法院' };
    }
    // 雄安新区 / 自贸区雄安片区优先归口容城县人民法院，避免 "（河北）" 被误判天津河北区或 "安新" 被误判保定高新区
    if (/(?:雄安新区|雄安片区|雄安高新区)/.test(addr)) {
      const xaCourt = COURT_DATA.find(function (c) { return c.court === '容城县人民法院'; }) || null;
      if (xaCourt) {
        const xaTh = getCourtThresholdInfo(xaCourt);
        return {
          found: true,
          unique: true,
          level: 'zone',
          courts: [xaCourt.court],
          court: xaCourt.court,
          threshold: xaTh.label || '',
          limitWan: xaTh.limitWan,
          upperCourtHint: xaTh.upperCourtHint,
          area: deriveCourtDisplayArea(xaCourt),
          note: SPECIAL_NOTES_TEXT[xaCourt.court] || '',
          hint: '识别雄安新区→容城县人民法院集中管辖'
        };
      }
    }
    const res = findCourt(addr);
    if (!res || !res.found || !res.courts || !res.courts.length) {
      return { found: false, unique: false, courts: [], court: '', threshold: '', area: '', note: '', hint: '未匹配到管辖法院' };
    }
    const courts = res.courts;
    const courtObjs = courts.map(function (name) {
      return COURT_DATA.find(function (c) { return c.court === name; });
    }).filter(Boolean);
    const first = courtObjs[0] || null;
    const thLabels = [];
    let minLimit = null;
    for (let i = 0; i < courtObjs.length; i++) {
      const ti = getCourtThresholdInfo(courtObjs[i]);
      if (ti.label && thLabels.indexOf(ti.label) < 0) thLabels.push(ti.label);
      if (ti.limitWan != null && (minLimit == null || ti.limitWan < minLimit)) minLimit = ti.limitWan;
    }
    const firstTh = getCourtThresholdInfo(first);
    return {
      found: true,
      unique: courts.length === 1,
      level: res.level || '',
      courts: courts,
      court: courts[0],
      threshold: thLabels.join(' / ') || firstTh.label || '',
      limitWan: minLimit != null ? minLimit : firstTh.limitWan,
      upperCourtHint: firstTh.upperCourtHint,
      area: deriveCourtDisplayArea(first),
      note: SPECIAL_NOTES_TEXT[courts[0]] || '',
      hint: res.hint || (res.reasons && res.reasons[0]) || ''
    };
  }

  const api = {
    version: VERSION,
    findCourt: findCourt,
    lookupAddress: lookupAddress,
    cleanInputAddress: cleanInputAddress,
    getCourtThresholdInfo: getCourtThresholdInfo,
    deriveCourtDisplayArea: deriveCourtDisplayArea,
    SPECIAL_NOTES_TEXT: SPECIAL_NOTES_TEXT
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.__GX_JURISDICTION__ = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
`;

const outPaths = process.argv.slice(2);
if (!outPaths.length) {
  outPaths.push(path.join(rootDir, 'dist', 'jurisdiction.js'));
}
for (const p of outPaths) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, outCode, 'utf8');
  console.log(`Generated ${p} (${(Buffer.byteLength(outCode, 'utf8') / 1024).toFixed(1)} KB)`);
}
