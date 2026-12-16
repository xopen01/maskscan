// 개인정보 치환 엔진
// - 규칙(단어 목록·번호 형식)은 rules/ 폴더에 있습니다. 이 파일은 규칙을 적용하는 처리만 담당합니다.
// - 외부 통신·저장 없음. 순수 함수 + 세션 객체(메모리)만 사용.

import * as NR from '../rules/names.js';
import * as PR from '../rules/numbers.js';
import * as OR from '../rules/orgs.js';
import { NER_OPTIONS as NO, KEEP_ORGS as KEEP_ORGS_TXT } from '../rules/ner.js';

const words = (s) => s.trim().split(/\s+/).filter(Boolean);
const byLenDesc = (a, b) => b.length - a.length;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- 규칙 읽기 ----------
const SURNAMES_2 = words(NR.SURNAMES_2);
const SURNAMES_1 = new Set(words(NR.SURNAMES_1));
const TITLES = words(NR.TITLES).sort(byLenDesc);
const TITLES_2 = words(NR.TITLES_FOR_2CHAR);
const JOSA = words(NR.JOSA);
const LABELS_STRONG = words(NR.LABELS_STRONG);
const LABELS_WEAK = words(NR.LABELS_WEAK);
const STOP = new Set(words(NR.NOT_NAMES));
const NAMEY = new Set(words(NR.NAME_LIKE_PREFIX));
const BAD_TAIL = new Set(words(NR.BAD_LAST_CHAR));
const OPT = NR.NAME_OPTIONS;
const CLOSING_RE = new RegExp(`(\\()?\\s?([가-힣]{2,4})\\s?(\\))?\\s?(?:${words(NR.CLOSINGS).join('|')})(?![가-힣])`, 'g');
const SEAL_RE = new RegExp(`([가-힣]{2,4})\\s?(?:${words(NR.SEAL_MARKS).map(esc).join('|')})`, 'g');
const TITLE_BEFORE_RE = new RegExp(`(?:${words(NR.TITLE_BEFORE_ENDINGS).join('|')})$`);

const INDUSTRY = words(OR.INDUSTRY_SUFFIX).sort(byLenDesc);
const NOT_ORGS = new Set(words(OR.NOT_ORGS));
const DEPT_UNITS = words(OR.DEPT_UNITS).sort(byLenDesc);
const DEPT_AUTO_UNITS = words(OR.DEPT_AUTO_UNITS || '').sort(byLenDesc);
const NOT_DEPTS = new Set(words(OR.NOT_DEPTS || ''));
const deptUnitOf = (w) => DEPT_AUTO_UNITS.find((u) => w.endsWith(u) && w.length - u.length >= 2);
const deptLabel = (w) => OR.MASK_TEXT + (DEPT_UNITS.find((u) => w.endsWith(u) && w.length > u.length) || '');
const KEEP_ORGS_SET = new Set(words(KEEP_ORGS_TXT));
// 가리지 않을 기관: 뒤에 '고시·장·규정' 등이 붙은 경우도 포함 (금융위원회고시, 금융감독원장)
const KEEP_TAIL = /^(고시|장|원장|위원장|규정|규칙|세칙|훈령|공고|검사|검사국|감독|직원|담당|보도자료|지침)/;
const KEEP_ORGS = { has: (n) => KEEP_ORGS_SET.has(n) || [...KEEP_ORGS_SET].some((k) => k.length >= 3 && n.startsWith(k) && KEEP_TAIL.test(n.slice(k.length))) };
const ENG_SUFFIX = words(OR.ENGLISH_SUFFIX);
// 대문자로 시작하는 영문 낱말 2~4개 묶음
const ENG_PHRASE_RE = /\b(?:[A-Z][A-Za-z&.'-]*\s){1,3}[A-Z][A-Za-z.]*(?:,?\s?Ltd\.?)?/g;
// 한 글자 다른지(OCR 오타 허용: Partmers ≈ Partners)
function nearWord(a, b) {
  a = a.toLowerCase(); b = b.toLowerCase();
  if (a === b) return true;
  if (b.length < 6 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}
const ORG_LABELS = words(OR.ORG_LABELS).sort(byLenDesc);
const AUTO_ORG_SRC = new Set(words(OR.AUTO_ORG_PATTERNS));
const ROLE_RE = new RegExp(`(?<![가-힣A-Za-z0-9&·])([가-힣A-Za-z0-9&·]{2,20})\\s?[(（](?:${words(OR.ROLE_IN_PAREN).join('|')})[)）]`, 'g');
const CORP_RE_SRC = `(?:\\(\\s?(?:${words(OR.CORP_MARKS_BRACKET).join('|')})\\s?\\)|[${words(OR.CORP_MARKS_SINGLE).join('')}]|(?:${words(OR.CORP_MARKS_WORD).join('|')}))`;
const ORG_TOKEN = '[가-힣A-Za-z0-9&·]{2,20}';
const W = '[가-힣A-Za-z0-9&·]';
// (주)한빛 / 주식회사 한빛  — 표시 바로 앞에 글자가 붙어 있으면 앞 단어의 꼬리로 봄
const CORP_PREFIX_RES = [
  new RegExp(`(?<!${W})${CORP_RE_SRC}(${ORG_TOKEN})`, 'g'),          // 붙여 씀
  new RegExp(`(?<!${W}\\s?)${CORP_RE_SRC}\\s(${ORG_TOKEN})`, 'g'),  // 띄어 씀
];
// 한빛(주) / 한빛 주식회사 — 표시 바로 뒤에 글자가 붙어 있으면 뒤 단어의 머리로 봄
const CORP_SUFFIX_RE = new RegExp(`(?<!${W})(${ORG_TOKEN})\\s?${CORP_RE_SRC}(?=(?:${[...JOSA].sort(byLenDesc).join('|')})?(?!${W}))`, 'g');

export const KIND_NAME = Object.fromEntries([
  ...Object.entries(PR.KINDS).map(([k, v]) => [k, v.title]),
  ['name', '성명'], ['org', '회사'], ['fixed', '단어장'], ['dept', '부서'],
]);

const HANGUL = /[가-힣]/;
const isHangul = (ch) => !!ch && HANGUL.test(ch);
const isWordCh = (ch) => !!ch && /[가-힣A-Za-z0-9&·]/.test(ch);
const startsWithAny = (s, list) => list.find((t) => s.startsWith(t));

function surnameLen(word) {
  for (const s of SURNAMES_2) if (word.startsWith(s) && word.length >= 3) return 2;
  return SURNAMES_1.has(word[0]) ? 1 : 0;
}

function plausibleName(c) {
  if (c.length < 2 || c.length > 4) return false;
  const sl = surnameLen(c);
  if (!sl) return false;
  const given = c.length - sl;
  if (given < 1 || given > 2) return false;
  if (STOP.has(c) || TITLES.includes(c)) return false;
  if (BAD_TAIL.has(c[c.length - 1])) return false;
  return true;
}
const weakPrefixOk = (c) => c.length < 3 || !STOP.has(c.slice(0, 2)) || NAMEY.has(c.slice(0, 2));

// 끝에 붙은 조사 떼기
function stripJosa(w) {
  for (const j of [...JOSA].sort(byLenDesc)) if (w.length - j.length >= 2 && w.endsWith(j)) return w.slice(0, -j.length);
  return w;
}

// ---------- 내 단어장 ----------
// 한 줄에 하나:  단어 > 바꿀글자 | 단어 > 부서 | 단어 > 회사 | 단어 > 성명
export function parseDictionary(text) {
  const entries = [];
  const errors = [];
  (text || '').split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = line.split(/\s*(?:→|->|=>|>|=)\s*/);
    const word = (m[0] || '').trim();
    const to = (m[1] || '').trim();
    if (word.length < 2) { errors.push(`${i + 1}번째 줄: 두 글자 이상 적어 주세요`); return; }
    let type = 'fixed', out = to;
    if (!to) {
      if (DEPT_UNITS.some((u) => word.endsWith(u) && word.length > u.length)) type = 'dept';
      else if (INDUSTRY.some((s) => word.endsWith(s))) type = 'org';
      else out = OR.MASK_TEXT;
    } else if (/^(부서)$/.test(to)) type = 'dept';
    else if (/^(회사|기관)$/.test(to)) type = 'org';
    else if (/^(성명|이름|사람)$/.test(to)) type = 'name';
    if (type === 'dept') {
      const unit = DEPT_UNITS.find((u) => word.endsWith(u) && word.length > u.length);
      out = OR.MASK_TEXT + (unit || '');
    }
    entries.push({ word, type, out });
  });
  return { entries, errors };
}

// ---------- 세션 ----------
export function createSession() {
  return {
    names: new Map(),       // 이름 → { letter, source: auto|tap|manual|dict }
    rejected: new Set(),
    orgs: new Map(),        // 회사 → { letter, source }
    orgRejected: new Set(),
    depts: new Set(),       // 부서로 확정(앞부분 XX)
    deptRejected: new Set(),
    ignoredPii: new Set(),
    nextName: 0,
    nextOrg: 0,
    dict: [],               // parseDictionary().entries
    ai: [],                 // AI가 찾은 회사·사람 [{ type: 'PS'|'OG', name, conf }]
  };
}

export function letterOf(i) {
  let s = '';
  i += 1;
  while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

export function addName(session, name, source) {
  name = name.trim();
  if (!name) return;
  session.rejected.delete(name);
  if (session.names.has(name)) {
    if (source !== 'auto') session.names.get(name).source = source;
    return;
  }
  session.names.set(name, { letter: letterOf(session.nextName++), source });
}
export function removeName(session, name) { session.names.delete(name); session.rejected.add(name); }
export function rejectCandidate(session, name) { session.rejected.add(name); }

export function addOrg(session, name, source) {
  name = name.trim();
  if (!name) return;
  session.orgRejected.delete(name);
  if (session.orgs.has(name)) return;
  session.orgs.set(name, { letter: letterOf(session.nextOrg++), source });
}
export function removeOrg(session, name) { session.orgs.delete(name); session.orgRejected.add(name); }
export function rejectOrg(session, name) { session.orgRejected.add(name); }

export function ignorePii(session, key) { session.ignoredPii.add(key); }

export function addDept(session, name) { session.deptRejected.delete(name); session.depts.add(name); }
export function removeDept(session, name) { session.depts.delete(name); session.deptRejected.add(name); }
export function rejectDept(session, name) { session.deptRejected.add(name); }

// 부서 후보: '~팀·~부·~센터·~본부·~지점…'으로 끝나는 말 (조사는 떼고)
function detectDepts(text) {
  const out = [];
  const re = new RegExp(`(?<!${W})([가-힣A-Za-z0-9&·]{3,14})(?!${W})`, 'g');
  let m;
  while ((m = re.exec(text))) {
    let w = m[1];
    const j = stripJosa(w);
    if (!deptUnitOf(j)) {
      // 띄어쓰기가 빠진 경우: '○○부총9명', '○○팀소속' → 부서 부분만
      const g = j.match(new RegExp(`^([가-힣A-Za-z]{2,}?(?:${DEPT_AUTO_UNITS.join('|')}))(?=총|소속|전체|인원|직원|\\d)`));
      if (g && deptUnitOf(g[1])) { out.push({ name: g[1], start: m.index, end: m.index + g[1].length }); continue; }
    }
    if (j !== w && deptUnitOf(j)) w = j;
    else if (/장$/.test(j) && deptUnitOf(j.slice(0, -1))) w = j.slice(0, -1);   // 재무팀장 → 재무팀
    if (!deptUnitOf(w) || NOT_DEPTS.has(w) || !/^[가-힣A-Za-z]/.test(w)) continue;
    if (/^\d/.test(w)) continue;
    out.push({ name: w, start: m.index, end: m.index + w.length });
  }
  return out;
}

// ---------- 번호 ----------
function shadowDigits(text) {
  const map = PR.DIGIT_LOOKALIKES;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (map[ch]) {
      const p = text[i - 1], n = text[i + 1];
      if ((p && /\d/.test(p)) || (n && /\d/.test(n))) { out += map[ch]; continue; }
    }
    out += ch;
  }
  return out;
}
const piiKey = (s) => s.replace(/[^\d*●xX]/g, '');

function findPii(text, session, taken) {
  const sh = shadowDigits(text);
  const spans = [];
  for (const rule of PR.RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(sh))) {
      let start = m.index, end = m.index + m[0].length;
      while (end > start && /\s/.test(sh[end - 1])) end--;
      while (start < end && /\s/.test(sh[start])) start++;
      const raw = sh.slice(start, end);
      if (rule.check && !rule.check(raw)) continue;
      if (taken(start, end) || spans.some((s) => start < s.end && end > s.start)) continue;
      const key = piiKey(raw);
      if (session.ignoredPii.has(key)) continue;
      spans.push({ start, end, t: 'pii', kind: rule.kind, key });
    }
  }
  return spans;
}

// ---------- 주소 ----------
// 개인정보 AI가 주소라고 본 구간. 숫자가 들어 있고 충분히 긴 것만 (도시 이름만 있는 경우 제외)
function findAddresses(text, session, taken) {
  const spans = [];
  for (const e of session.ai || []) {
    if (e.type !== 'AD' || e.conf < NO.addrAutoConf) continue;
    const a = e.name.replace(/\s+/g, '');
    if (a.length < NO.addrMinLen || !/\d/.test(a)) continue;
    const key = 'addr:' + a;
    if (session.ignoredPii.has(key)) continue;
    const re = new RegExp([...a].map(esc).join('\\s*'), 'g');   // 줄바꿈·띄어쓰기가 달라도 찾기
    let m;
    while ((m = re.exec(text))) {
      const st = m.index, en = st + m[0].length;
      if (taken(st, en) || spans.some((x) => st < x.end && en > x.start)) continue;
      spans.push({ start: st, end: en, t: 'pii', kind: 'addr', key });
    }
  }
  return spans;
}

// ---------- 이름 ----------
function hangulRuns(text) {
  const runs = [];
  const re = /[가-힣]+/g;
  let m;
  while ((m = re.exec(text))) runs.push({ start: m.index, end: m.index + m[0].length, s: m[0] });
  return runs;
}

function detectNames(text, piiSpans, taken) {
  const auto = [], weak = [];
  const runs = hangulRuns(text);
  const lineHasPii = (pos) => {
    const ls = text.lastIndexOf('\n', pos - 1) + 1;
    let le = text.indexOf('\n', pos); if (le < 0) le = text.length;
    return piiSpans.some((s) => s.start < le && s.end > ls);
  };

  // (0) 서명: (홍길동)드림 / 홍길동 올림 / 홍길동 (인)
  let cm;
  CLOSING_RE.lastIndex = 0;
  while ((cm = CLOSING_RE.exec(text))) {
    const n = cm[2], pos = cm.index + cm[0].indexOf(n);
    const paren = !!(cm[1] && cm[3]);
    if (isHangul(text[pos - 1]) || taken(pos, pos + n.length)) continue;
    if ((paren || n.length >= 3) && plausibleName(n)) auto.push({ name: n, pos });
  }
  SEAL_RE.lastIndex = 0;
  while ((cm = SEAL_RE.exec(text))) {
    const n = cm[1], pos = cm.index;
    if (isHangul(text[pos - 1]) || taken(pos, pos + n.length)) continue;
    if (plausibleName(n)) auto.push({ name: n, pos });
  }

  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    if (taken(run.start, run.end)) continue;
    const s = run.s;

    // (1) 항목명 뒤 이름: "성명: 홍길동", "예금주 홍길동"
    let lab = null;
    for (const l of [...LABELS_STRONG, ...LABELS_WEAK]) {
      if (s === l || (s.endsWith(l) && s.length - l.length <= 2)) { lab = l; break; }
    }
    if (!lab && s === '명' && /성\s+명$/.test(text.slice(Math.max(0, run.end - 5), run.end))) lab = '성명';
    if (lab) {
      const strong = LABELS_STRONG.includes(lab);
      const sep = text.slice(run.end).match(/^[\s:：)\]|·]{0,4}/)[0];
      const next = runs[r + 1];
      if ((strong || sep.length) && next && next.start === run.end + sep.length && !sep.includes('\n\n')) {
        let cand = next.s;
        for (let k = Math.min(4, cand.length - 1); k >= 2; k--) {
          const rest = cand.slice(k);
          if (startsWithAny(rest, TITLES) || JOSA.includes(rest)) { cand = cand.slice(0, k); break; }
        }
        if (plausibleName(cand) && (strong || cand.length >= 3)) auto.push({ name: cand, pos: next.start });   // 약한 항목명 뒤는 3글자 이상만
      }
      continue;
    }

    // (1-2) 직급이 이름 앞에 오는 경우: "대표이사 홍길동", "B부문장 홍길동"
    {
      const nx = runs[r + 1];
      if (nx && /^[ \t]{1,3}$/.test(text.slice(run.end, nx.start)) && s.length <= 6 && (TITLES.includes(s) || TITLE_BEFORE_RE.test(s))) {
        let cand = nx.s;
        for (let k = Math.min(4, cand.length - 1); k >= 3; k--) {
          const rest = cand.slice(k);
          if (JOSA.includes(rest) || startsWithAny(rest, TITLES)) { cand = cand.slice(0, k); break; }
        }
        if (cand.length >= 3 && plausibleName(cand)) auto.push({ name: cand, pos: nx.start });
      }
    }

    // (2) 직급·호칭이 붙은 이름: "홍길동과장", "홍길동님"
    let matched = false;
    for (let k = Math.min(4, s.length - 1); k >= 2; k--) {
      const c = s.slice(0, k), rest = s.slice(k);
      if (startsWithAny(rest, TITLES) && plausibleName(c)) {
        if (k === 2 && !TITLES_2.some((t) => rest.startsWith(t))) continue;
        auto.push({ name: c, pos: run.start });
        matched = true; break;
      }
    }
    if (matched) continue;
    //     띄어 쓴 호칭: "홍길동 과장"
    const next = runs[r + 1];
    if (next && next.start === run.end + 1 && text[run.end] === ' ' && startsWithAny(next.s, TITLES)) {
      if (s.length >= 3 && plausibleName(s)) { auto.push({ name: s, pos: run.start }); continue; }
    }

    // (3) 조사만 붙은 이름(애매): "홍길동이", "홍길동에게"
    for (let k = Math.min(4, s.length - 1); k >= OPT.candidateMinLength; k--) {
      const c = s.slice(0, k), rest = s.slice(k);
      if (JOSA.includes(rest) && plausibleName(c) && weakPrefixOk(c)) { weak.push({ name: c, pos: run.start }); matched = true; break; }
    }
    if (matched) continue;

    // (4) 번호가 있는 줄에 홀로 선 이름(애매): "홍길동 010-1234-5678"
    if (OPT.standaloneInPiiLine && s.length >= 3 && s.length <= 4 && plausibleName(s) && weakPrefixOk(s) && lineHasPii(run.start)) {
      weak.push({ name: s, pos: run.start });
    }
  }
  return { auto, weak };
}

// 이름이 쓰인 위치 (loose: 앞뒤 글자 상관없이)
function occurrences(text, name, loose) {
  const out = [];
  let i = 0;
  while ((i = text.indexOf(name, i)) >= 0) {
    const end = i + name.length;
    let ok = true;
    if (!loose) {
      if (isHangul(text[i - 1])) ok = false;
      if (ok && isHangul(text[end])) {
        let j = end; while (isHangul(text[j])) j++;
        const rest = text.slice(end, j);
        ok = !!startsWithAny(rest, TITLES) || JOSA.includes(rest) || JOSA.some((js) => rest.startsWith(js) && rest.length <= js.length + 2);
      }
    }
    if (ok) out.push({ start: i, end });
    i = end;
  }
  return out;
}

// ---------- 회사 ----------
// 줄바꿈으로 갈라진 단어 이어 붙이기(회사명 판단용) — 원래 위치 대응표도 함께
function joinBrokenLines(text) {
  let out = '';
  const map = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n' && isWordCh(text[i - 1]) && isWordCh(text[i + 1])) {
      // 영문 사이 줄바꿈은 띄어쓰기로, 한글 사이는 붙여 씀
      if (/[A-Za-z]/.test(text[i - 1]) && /[A-Za-z]/.test(text[i + 1])) { map.push(i); out += ' '; }
      continue;
    }
    map.push(i); out += text[i];
  }
  return { out, map };
}

// 회사명 위치: 글자 사이에 줄바꿈이 끼어 있어도 찾음
function orgOccurrences(text, name) {
  const re = new RegExp([...name].map((c) => (/\s/.test(c) ? '\\s+' : esc(c))).join('\\n?'), 'g');
  const res = [];
  let m;
  while ((m = re.exec(text))) res.push({ start: m.index, end: m.index + m[0].length });
  return res;
}

function detectOrgs(origText, origTaken) {
  const { out: text, map } = joinBrokenLines(origText);
  const taken = (a, b) => origTaken(map[a], map[b - 1] + 1);
  const found = [];
  const push = (name, pos, src) => {
    name = stripJosa(name);
    if (name.length < 2 || NOT_ORGS.has(name) || /^\d+$/.test(name)) return;
    found.push({ name, pos, src });
  };
  // (주) 앞뒤
  for (const re of [...CORP_PREFIX_RES, CORP_SUFFIX_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const name = m[1];
      const pos = m.index + m[0].indexOf(name);
      if (!taken(pos, pos + name.length)) push(name, pos, 'corp');
    }
  }
  // 유동화회사: ○○제일차, ○○제이차, ○○제1차
  const spcRe = /([가-힣A-Za-z]{2,}제[일이삼사오육칠팔구십\d]{1,3}차)/g;
  let sm;
  while ((sm = spcRe.exec(text))) if (!taken(sm.index, sm.index + sm[1].length)) push(sm[1], sm.index, 'spc');
  // 영문 회사명: Absolute Partners, Hanbit Capital (꼬리 낱말은 한 글자 오타 허용)
  ENG_PHRASE_RE.lastIndex = 0;
  let em;
  while ((em = ENG_PHRASE_RE.exec(text))) {
    const name = em[0].replace(/[.,\s]+$/, '');
    if (/^(The|A|An|This|That|Our|Your|Its|Their|Each|Every|Any|All)\s/.test(name)) continue;
    const ws = name.replace(/,?\s?Ltd\.?$/, '').split(/\s+/);
    const last = ws[ws.length - 1].replace(/\.$/, '');
    if (!ENG_SUFFIX.some((sf) => nearWord(last, sf))) continue;
    if (!taken(em.index, em.index + em[0].length)) found.push({ name, pos: em.index, src: 'eng' });
  }
  // 회사를 가리키는 항목명 바로 뒤: 매수법인(○○), 회사명: ○○, 거래처 ○○
  for (const lab of ORG_LABELS) {
    // 항목명 뒤에 콜론이나 괄호가 있어야 함(일반 문장 오탐 방지)
    const lr = new RegExp(`${esc(lab)}\\s?[:：(（]\\s?(?:([A-Za-z][A-Za-z0-9&.' -]{1,40}?)(?=\\s?[)）,/\\n]|$)|([가-힣A-Za-z0-9&·]{2,20}))`, 'g');
    let lm;
    while ((lm = lr.exec(text))) {
      const raw = (lm[1] || lm[2]).trim();
      const name = lm[1] ? raw : stripJosa(raw);
      const pos = lm.index + lm[0].indexOf(raw);
      if (name.length >= 2 && !NOT_ORGS.has(name) && !STOP.has(name) && !taken(pos, pos + name.length)) found.push({ name, pos, src: 'label' });
    }
  }
  // 괄호 속 역할: 한빛(위탁자) — 사람 이름처럼 생겼으면 회사 후보에서 제외(이름 규칙이 처리)
  ROLE_RE.lastIndex = 0;
  let rm;
  while ((rm = ROLE_RE.exec(text))) {
    const n = rm[1];
    if (!taken(rm.index, rm.index + n.length) && !plausibleName(n) && !STOP.has(n)) push(n, rm.index, 'role');
  }
  // 업종 꼬리: ○○증권, ○○자산운용
  const re = /[가-힣A-Za-z0-9&·]+/g;
  let m;
  while ((m = re.exec(text))) {
    const run = m[0];
    if (taken(m.index, m.index + run.length)) continue;
    for (const suf of INDUSTRY) {
      const idx = run.indexOf(suf);
      if (idx < OR.ORG_MIN_PREFIX) continue;
      const core = run.slice(0, idx + suf.length);
      const rest = run.slice(idx + suf.length);
      if (rest && !JOSA.includes(rest)) continue;
      if (NOT_ORGS.has(core)) break;
      push(core, m.index, 'ind');
      break;
    }
  }
  return found;
}

// ---------- 분석 ----------
export function analyze(text, session) {
  const spans = [];
  const taken = (a, b) => spans.some((s) => a < s.end && b > s.start);

  // 0) 단어장 (최우선)
  const dict = [...session.dict].sort((a, b) => b.word.length - a.word.length);
  for (const e of dict) {
    if (e.type === 'name') { if (!session.rejected.has(e.word) && !session.names.has(e.word)) addName(session, e.word, 'dict'); continue; }
    if (e.type === 'org') { if (!session.orgRejected.has(e.word) && !session.orgs.has(e.word)) addOrg(session, e.word, 'dict'); continue; }
    const re = new RegExp([...e.word].map((c) => (/\s/.test(c) ? '' : esc(c))).filter(Boolean).join('\\s?'), 'g');
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) { re.lastIndex++; continue; }
      if (taken(m.index, m.index + m[0].length)) continue;
      spans.push({ start: m.index, end: m.index + m[0].length, t: 'fixed', out: e.out, type: e.type, word: e.word });
    }
  }

  // 1) 번호
  const pii = findPii(text, session, taken);
  // 1-1) 주소 (개인정보 AI가 찾은 것)
  pii.push(...findAddresses(text, session, (x, y) => taken(x, y) || pii.some((p) => x < p.end && y > p.start)));
  spans.push(...pii);

  // 2) 이름 판정
  const { auto, weak } = detectNames(text, pii, taken);
  auto.sort((a, b) => a.pos - b.pos);
  for (const a of auto) if (!session.rejected.has(a.name)) addName(session, a.name, 'auto');

  // 2-1) 괄호 속 역할 앞의 사람 이름(애매): 홍길동(위탁자)
  ROLE_RE.lastIndex = 0;
  let rn;
  while ((rn = ROLE_RE.exec(text))) {
    const n = rn[1];
    if (n.length >= 3 && plausibleName(n) && !taken(rn.index, rn.index + n.length)) weak.push({ name: n, pos: rn.index });
  }

  // 3) 회사 후보
  const orgFound = detectOrgs(text, taken);

  // 3-1) AI가 찾은 회사·사람
  for (const e of session.ai || []) {
    if (e.type === 'OG') {
      const n = stripJosa(e.name);
      if (deptUnitOf(n) && !INDUSTRY.some((x) => n.endsWith(x))) continue;   // 부서 모양은 아래 부서 후보에서 처리
      if (n.length < 2 || KEEP_ORGS.has(n) || NOT_ORGS.has(n) || session.orgRejected.has(n) || /^\d+$/.test(n)) continue;
      const alsoPattern = orgFound.some((o) => o.name === n);   // 회사 모양 규칙에도 걸림
      if (e.conf >= NO.orgAutoConf || (alsoPattern && e.conf >= NO.orgCandConf)) { if (!session.orgs.has(n)) addOrg(session, n, 'ai'); }
      else if (e.conf >= NO.orgCandConf) orgFound.push({ name: n, pos: e.pos || 0 });
    } else if (e.type === 'PS') {
      // AI가 이름만 정확히 짚은 경우 '하은·지은'처럼 조사 모양으로 끝나는 이름을 잘라내지 않음
      let n = stripJosa(e.name);
      if (n !== e.name && n.length === 2 && plausibleName(e.name)) n = e.name;
      if (!/^[가-힣]{2,4}$/.test(n) || STOP.has(n) || TITLES.includes(n) || session.rejected.has(n)) continue;
      const alsoRule = weak.some((w) => w.name === n);   // 규칙도 이름 후보로 봄(조사 붙은 이름 등)
      // 다른 AI도 같은 이름을 찾음 (세 글자 이상만: 두 글자는 일반 단어와 헷갈림)
      const alsoOther = n.length >= 3 && session.ai.some((x) => x.type === 'PS' && (x.src || 'ner') !== (e.src || 'ner') && x.conf >= NO.personCandConf && stripJosa(x.name) === n);
      const aloneOk = (NO.personAloneAuto || {})[e.src || 'ner'] !== false;
      const strongAi = aloneOk && e.conf >= NO.personAutoConf && n.length >= 3;   // 두 글자는 일반 단어와 헷갈려 AI 단독 자동 치환 안 함
      if ((strongAi || ((alsoRule || alsoOther) && e.conf >= NO.personCandConf)) && plausibleName(n)) { if (!session.names.has(n)) addName(session, n, 'ai'); }
      else if (e.conf >= NO.personCandConf && plausibleName(n)) weak.push({ name: n, pos: e.pos || 0 });   // 이름 모양일 때만 후보
    }
  }

  // 3-1b) 서로 다른 회사 규칙 두 가지 이상에 걸린 이름은 자동 확정 (예: 매수법인(…) + 영문 Partners)
  {
    const srcs = new Map();
    for (const o of orgFound) if (o.src) { if (!srcs.has(o.name)) srcs.set(o.name, new Set()); srcs.get(o.name).add(o.src); }
    for (const [n, set] of srcs) {
      if (session.orgs.has(n) || session.orgRejected.has(n)) continue;
      // 서로 다른 규칙 두 가지 이상, 또는 확실한 회사 모양((주)·유동화회사)이면 자동
      if (set.size >= 2 || [...set].some((x) => AUTO_ORG_SRC.has(x))) addOrg(session, n, 'auto');
    }
  }

  // 3-2) 같은 계열 유동화회사: 하나가 확정되면 나머지(제이차·제삼차…)도 확정
  const spcBase = (n) => n.replace(/제[일이삼사오육칠팔구십\d]{1,3}차$/, '');
  for (const o of orgFound) {
    if (!/제[일이삼사오육칠팔구십\d]{1,3}차$/.test(o.name) || session.orgs.has(o.name) || session.orgRejected.has(o.name)) continue;
    const b = spcBase(o.name);
    if (b.length >= 2 && [...session.orgs.keys()].some((k) => k !== o.name && spcBase(k) === b)) addOrg(session, o.name, 'auto');
  }

  // 4) 확정 이름·회사 표시 (긴 것부터)
  const marks = [
    ...[...session.names.keys()].map((n) => ({ n, t: 'name', loose: ['manual', 'dict'].includes(session.names.get(n).source) })),
    ...[...session.orgs.keys()].map((n) => ({ n, t: 'org', loose: true })),
  ].sort((a, b) => b.n.length - a.n.length);
  for (const { n, t, loose } of marks) {
    for (const o of (t === 'org' ? orgOccurrences(text, n) : occurrences(text, n, loose))) {
      if (t === 'org' && (isWordCh(text[o.start - 1]) && !/[)㈜]/.test(text[o.start - 1]))) continue;
      if (taken(o.start, o.end)) continue;
      spans.push({ ...o, t, name: n });
    }
  }

  // 4-1) 부서: 확정은 앞부분 XX, 나머지는 노란 부서 후보
  const deptFound = detectDepts(text).filter((d) => !session.deptRejected.has(d.name) && !KEEP_ORGS.has(d.name));
  for (const d of deptFound) {
    if (taken(d.start, d.end)) continue;
    spans.push({ start: d.start, end: d.end, t: session.depts.has(d.name) ? 'dept' : 'dcand', name: d.name });
  }

  // 5) 애매한 후보
  const weakNames = [...new Set(weak.map((w) => w.name))].filter((n) => !session.names.has(n) && !session.rejected.has(n)).sort(byLenDesc);
  for (const n of weakNames) for (const o of occurrences(text, n, false)) if (!taken(o.start, o.end)) spans.push({ ...o, t: 'cand', name: n });
  const orgCands = [...new Set(orgFound.map((o) => o.name))].filter((n) => !session.orgs.has(n) && !session.orgRejected.has(n)).sort(byLenDesc);
  for (const n of orgCands) for (const o of orgOccurrences(text, n)) {
    if (isWordCh(text[o.start - 1]) && !/[)㈜]/.test(text[o.start - 1])) continue;
    if (!taken(o.start, o.end)) spans.push({ ...o, t: 'ocand', name: n });
  }

  spans.sort((a, b) => a.start - b.start);

  // 5) 구간 → 결과
  const counters = {};
  const keyLabel = new Map();
  const segments = [];
  const piiMap = [];
  const fixedMap = new Map();
  let pos = 0;
  for (const sp of spans) {
    if (sp.start > pos) segments.push({ t: 'text', s: text.slice(pos, sp.start) });
    const orig = text.slice(sp.start, sp.end);
    if (sp.t === 'pii') {
      const kd = PR.KINDS[sp.kind];
      const mk = sp.kind + ':' + sp.key;
      let label = keyLabel.get(mk);
      if (!label) {
        counters[sp.kind] = (counters[sp.kind] || 0) + 1;
        label = kd.numbered ? `[${kd.label}${counters[sp.kind]}]` : `[${kd.label}]`;
        keyLabel.set(mk, label);
        piiMap.push({ kind: sp.kind, label, orig, key: sp.key });
      }
      segments.push({ t: 'pii', kind: sp.kind, label, orig, key: sp.key });
    } else if (sp.t === 'fixed') {
      if (!fixedMap.has(sp.word)) fixedMap.set(sp.word, { kind: sp.type, label: sp.out, orig: sp.word, source: 'dict' });
      segments.push({ t: 'fixed', label: sp.out, orig, word: sp.word });
    } else if (sp.t === 'name') {
      segments.push({ t: 'name', label: `[성명${session.names.get(sp.name).letter}]`, orig, name: sp.name });
    } else if (sp.t === 'org') {
      segments.push({ t: 'org', label: `[회사${session.orgs.get(sp.name).letter}]`, orig, name: sp.name });
    } else if (sp.t === 'dept') {
      segments.push({ t: 'dept', label: deptLabel(sp.name), orig, name: sp.name });
    } else {
      segments.push({ t: sp.t, orig, name: sp.name });
    }
    pos = sp.end;
  }
  if (pos < text.length) segments.push({ t: 'text', s: text.slice(pos) });

  const used = (t, n) => segments.some((g) => g.t === t && g.name === n);
  const nameMap = [...session.names.entries()].filter(([n]) => used('name', n))
    .map(([n, v]) => ({ kind: 'name', label: `[성명${v.letter}]`, orig: n, source: v.source }));
  const orgMap = [...session.orgs.entries()].filter(([n]) => used('org', n))
    .map(([n, v]) => ({ kind: 'org', label: `[회사${v.letter}]`, orig: n, source: v.source }));

  const deptMap = [...session.depts].filter((n) => used('dept', n))
    .map((n) => ({ kind: 'dept', label: deptLabel(n), orig: n, source: 'tap' }));
  return {
    segments,
    mapping: [...nameMap, ...orgMap, ...deptMap, ...fixedMap.values(), ...piiMap],
    deptCandidates: [...new Set(segments.filter((g) => g.t === 'dcand').map((g) => g.name))],
    candidates: weakNames.filter((n) => used('cand', n)),
    orgCandidates: orgCands.filter((n) => used('ocand', n)),
  };
}

export function toPlain(segments) {
  return segments.map((g) => (g.t === 'text' ? g.s : (g.t === 'cand' || g.t === 'ocand' || g.t === 'dcand') ? g.orig : g.label)).join('');
}
