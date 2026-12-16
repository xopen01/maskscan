// 규칙 점검: rules/tests.js 의 예문을 돌려 기대 결과와 비교
import { createSession, analyze, toPlain, parseDictionary } from './mask.js';
import { CASES, TEST_DICTIONARY } from '../rules/tests.js';
import { RULES_VERSION, RULES_DATE } from '../rules/version.js';

const $ = (s) => document.querySelector(s);
const sameSet = (a = [], b = []) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

$('#ver').textContent = `규칙 ${RULES_VERSION} (${RULES_DATE})`;
const dict = parseDictionary(TEST_DICTIONARY).entries;
let pass = 0, fail = 0;
const tbody = $('#rows');

for (const c of CASES) {
  let out = '', cands = [], orgCands = [], depts = [], err = null;
  try {
    const s = createSession();
    if (c.dict) s.dict = dict;
    if (c.ai) s.ai = c.ai;
    const r = analyze(c.input, s);
    out = toPlain(r.segments);
    cands = r.candidates;
    depts = r.deptCandidates || [];
    orgCands = r.orgCandidates;
  } catch (e) { err = e; }
  const ok = !err && out === c.expect && sameSet(cands, c.cands) && sameSet(orgCands, c.orgCands) && (!c.depts || sameSet(depts, c.depts));
  ok ? pass++ : fail++;

  const tr = document.createElement('tr');
  tr.className = ok ? 'ok' : 'ng';
  const td1 = document.createElement('td'); td1.textContent = ok ? '통과' : '실패';
  const td2 = document.createElement('td'); td2.textContent = c.group;
  const td3 = document.createElement('td');
  const line = (label, text, cls) => {
    const d = document.createElement('div');
    d.className = cls || '';
    const b = document.createElement('b'); b.textContent = label;
    d.append(b, document.createTextNode(text));
    td3.appendChild(d);
  };
  line('예문 ', c.input);
  if (c.note) line('메모 ', c.note, 'note');
  line('기대 ', c.expect + fmt(c.cands, c.orgCands));
  if (!ok) line('실제 ', err ? '오류: ' + err.message : out + fmt(cands, orgCands), 'got');
  tr.append(td1, td2, td3);
  tbody.appendChild(tr);
}

function fmt(c = [], o = []) {
  const p = [];
  if (c.length) p.push('이름후보: ' + c.join(', '));
  if (o.length) p.push('회사후보: ' + o.join(', '));
  return p.length ? '  〔' + p.join(' / ') + '〕' : '';
}

$('#summary').textContent = `통과 ${pass} / 실패 ${fail} (전체 ${CASES.length})`;
$('#summary').classList.add(fail ? 'bad' : 'good');
$('#only-fail').addEventListener('change', (e) => document.body.classList.toggle('only-fail', e.target.checked));
