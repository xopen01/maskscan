// 개인정보 치환 엔진
// 입력: 인식된 원문 텍스트 / 출력: 구간(segment) 목록과 매핑표
// 외부 통신·저장 없음. 순수 함수 + 세션 객체(메모리)만 사용.

const HANGUL = /[가-힣]/;
const isHangul = (ch) => !!ch && HANGUL.test(ch);

// ---------- 성씨 ----------
const SURNAMES_2 = ['남궁', '제갈', '선우', '독고', '사공', '황보', '서문', '동방', '어금', '망절'];
const SURNAMES_1 = new Set(('김 이 박 최 정 강 조 윤 장 임 한 오 서 신 권 황 안 송 전 홍 유 고 문 양 손 배 백 허 남 심 노 하 곽 성 차 주 ' +
  '우 구 민 류 나 진 지 엄 채 원 천 방 공 현 함 변 염 여 추 도 소 석 선 설 마 길 연 위 표 명 기 반 라 왕 금 옥 육 인 ' +
  '맹 제 모 탁 국 어 은 편 용 예 경 봉 사 부 엽 탕 견').split(/\s+/));

function surnameLen(word) {
  for (const s of SURNAMES_2) if (word.startsWith(s) && word.length >= 3) return 2;
  return SURNAMES_1.has(word[0]) ? 1 : 0;
}

// ---------- 이름 뒤에 붙는 직급·호칭 ----------
const TITLES = [
  '대표이사', '부사장', '부회장', '본부장', '센터장', '부지점장', '지점장', '위원장', '연구원', '선생님', '변호사', '회계사',
  '세무사', '법무사', '노무사', '감사역', '검사역', '조사역', '심사역', '전문위원', '수석검사역', '주무관', '사무관', '서기관',
  '부부장', '차장대우', '과장대리', '고객님', '매니저', '담당자', '팀원',
  '과장', '차장', '부장', '대리', '사원', '주임', '계장', '팀장', '실장', '점장', '소장', '이사', '상무', '전무', '사장', '회장',
  '대표', '위원', '의원', '고객', '선생', '교수', '박사', '고문', '수석', '책임', '선임', '프로', '담당', '직원', '행원', '국장',
  '님', '씨', '군',
];
// 조사
const JOSA = ['에게서', '께서는', '께서', '에게', '한테', '으로', '로서', '로써', '이랑', '이나', '에서', '부터', '까지',
  '과의', '와의', '은', '는', '이', '가', '을', '를', '의', '와', '과', '도', '만', '께', '로', '에'];

// 이름 앞에 오는 항목명(라벨)
const LABELS_STRONG = ['고객성명', '고객명', '성명', '성 명', '이름', '예금주', '계좌주', '명의인', '수익자', '위탁자', '피상속인',
  '상속인', '신청인', '작성자', '대리인', '보호자', '수령인', '받는분', '보내는분', '의뢰인', '계약자', '피보험자', '대표자', '소유자'];
const LABELS_WEAK = ['고객', '담당자', '담당', '본인', '투자자', '직원', '사원', '작성', '확인자', '결재자'];

// ---------- 성씨로 시작하는 일반 단어(이름 아님) ----------
const STOP = new Set(`
이번 이후 이전 이상 이하 이내 이외 이미 이용 이체 이자 이익 이사 이유 이름 이력 이행 이의 이견 이관 이동 이해 이와 이에 이를 이는 이가 이또한
이용자 이용료 이자율 이사회 이사장 이번달 이번주 이상의 이하의 이내에 이미지 이메일 이용한 이후에
정도 정보 정리 정상 정산 정기 정책 정확 정해 정한 정함 정의 정지 정정 정당 정말 정부 정식 정규 정답 정기적 정보를 정확히 정산금 정기예
조사 조건 조회 조치 조직 조합 조정 조기 조속 조금 조달 조항 조사역 조사서 조회서
신청 신규 신고 신용 신탁 신분 신속 신설 신청서 신청인 신청자 신고서 신용도 신탁사 신분증 신규로
전체 전화 전결 전산 전송 전자 전월 전년 전일 전무 전부 전반 전문 전달 전환 전략 전원 전국 전담 전제 전적 전액 전후 전화번 전반적 전문가
고객 고지 고유 고정 고려 고령 고발 고소 고시 고객님 고지서 고령자 고정적
공시 공지 공문 공동 공정 공급 공개 공고 공통 공제 공식 공유 공모 공모주
주문 주식 주소 주민 주요 주의 주간 주관 주임 주로 주주 주된 주소지 주민번 주민세 주식회 주기적
장기 장부 장내 장외 장소 장애 장점 장래
한도 한국 한편 한번 한정 한해 한글 한계 한꺼번
최근 최종 최대 최소 최초 최고 최저 최선 최대한 최소한
강화 강제 강조 강의
윤리
임원 임직원 임의 임시 임대 임금 임차 임무 임원진
오전 오후 오류 오늘 오직 오히려
서류 서명 서비스 서울 서면 서식 서버 서로 서약 서약서
송금 송부 송금액 송신
안내 안전 안정 안건 안에 안내서
유의 유가 유지 유형 유효 유선 유사 유일 유리 유출 유의사 유가증
문의 문서 문제 문자 문구 문항 문의자
양식 양도 양해 양호 양측
손실 손익 손해 손님
배정 배당 배포 배치 배상
백만 백업
허위 허가 허용
남은 남기 남아 남부
노력 노출 노동
하나 하기 하고 하는 하여 하며 하지 하면 하였
성명 성과 성격 성실 성장 성공 성향 성별 성명란
차장 차액 차입 차감 차이 차후 차량 차입자 차단
구분 구매 구좌 구성 구체 구조 구간 구매자 구체적
민원 민감 민원인 민사
나머지 나중 나이
진행 진술 진단 진위
지점 지급 지정 지원 지시 지금 지난 지역 지연 지속 지분 지급일 지점장 지원자
원금 원장 원본 원칙 원래 원인 원화 원천 원활
천만
방법 방문 방식 방안 방침 방향
현재 현금 현황 현장 현물
변경 변동 변호 변제
여부 여신 여러 여기 여전 여유
도래 도입 도움 도달
소속 소득 소명 소송 소유 소액 소비자 소득세 소명서
선물 선택 선정 선행 선임 선의
설명 설정 설치 설명서
마감 마케팅 마련 마치
명의 명세 명단 명확 명시 명의인 명세서
기간 기준 기타 기존 기록 기재 기본 기관 기업 기한 기안 기준일 기안자 기본적
반영 반환 반드시 반면 반대
금액 금융 금리 금일 금지 금번 금융사
인출 인정 인감 인원 인터넷 인증
제출 제공 제한 제외 제도 제시 제반 제공자 제출서
모든 모두 모집 모바일
국내 국외 국가 국세
어음 어떤 어려
은행 은행명
예금 예수금 예정 예외 예약 예상 예시 예금주
경우 경과 경영 경로 경고
사항 사유 사용 사실 사본 사전 사후 사업 사례 사용자 사업자 사무실 사장 사원
부서 부분 부족 부담 부여 부당 부정 부재 부동산
용도 용어
위험 위반 위탁 위치 위임 위원 위탁자 위임장
표시 표준
함께
연락 연도 연장 연계 연간 연락처 연말 연체
우선 우대 우편 우수
라인
가능 가입 가격 가족 가입자
대표 대상 대리 대출 대해 대한 대비 대금 대체 대여
동일 동의 동안 동시 동의서
상기 상품 상태 상환 상담 상세 상장 상기의
수익 수수료 수령 수정 수익자 수신 수입 수준
해당 해지 해외 해제
화면
후속
진술서 신청서 확인서 계약서 소명서 보고서 의견서 동의서 위임장 증명서 설명서 신고서 청구서 지시서 명세서 기안서 품의서 결의서 경위서 사유서 서약서 사직서 시말서 견적서 통지서 안내서 요청서 회신서 답변서 제안서 신분증 영수증
주민번호 전화번호 계좌번호 카드번호 주민등록 연락처 생년월일 휴대폰 핸드폰 주소 전화 번호 이메일 직위 직급 소속 부서명 지점명
`.trim().split(/\s+/));

// 이름 끝에 잘 오지 않는 글자(일반 명사 꼬리)
const BAD_TAIL = new Set('적 료 율 률 액 팀 부 실 점 청 처 층 측 별 등 들 월 년 건 회 량 값 법 내 외 간 급 세 품 사 함 및 상'.split(/\s+/));
// 일반 단어로도 쓰이지만 이름 첫 두 글자로도 흔한 조합(애매 후보 판정 시 예외)
const NAMEY = new Set('이상 이미 이유 정상 정지 정기 유지 조정 한정 지원 하나 송이 은행 진주 성진'.split(' '));
const weakPrefixOk = (c) => c.length < 3 || !STOP.has(c.slice(0, 2)) || NAMEY.has(c.slice(0, 2));

function plausibleName(c, { strictTail = true } = {}) {
  if (c.length < 2 || c.length > 4) return false;
  const sl = surnameLen(c);
  if (!sl) return false;
  const given = c.length - sl;
  if (given < 1 || given > 2) return false;
  if (STOP.has(c)) return false;
  if (TITLES.includes(c)) return false;
  if (strictTail && BAD_TAIL.has(c[c.length - 1])) return false;
  return true;
}

// ---------- 숫자 오인식 보정용 그림자 문자열(길이 동일) ----------
function shadowDigits(text) {
  const map = { O: '0', o: '0', D: '0', I: '1', l: '1', '|': '1', '!': '1' };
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

const D = '[\\d*●xX]';      // 숫자 또는 가림 문자
const H = '\\s?[-–—~]\\s?';    // 하이픈류(앞뒤 공백 허용)

const PII_RULES = [
  {
    kind: 'rrn',
    re: new RegExp(`(?<![0-9])\\d{6}(?:${H}|\\s)[1-8*●]${D}{6}[*●]?(?![0-9])`, 'g'),
  },
  {
    kind: 'rrn', // 하이픈 없는 13자리: 생년월일 형태일 때만
    re: /(?<![0-9])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[1-8]\d{6}(?![0-9])/g,
  },
  {
    kind: 'card',
    re: new RegExp(`(?<![0-9])\\d{4}(?:[-–— ]${D}{4}){2}[-–— ]${D}{3,4}(?![0-9])|(?<![0-9])\\d{4}[-–— ]${D}{6}[-–— ]${D}{5}(?![0-9])`, 'g'),
  },
  {
    kind: 'card', // 16자리 연속 + 룬 검증
    re: /(?<![0-9])\d{16}(?![0-9])/g,
    check: (s) => luhn(s.replace(/\D/g, '')),
  },
  {
    kind: 'phone',
    re: new RegExp(`(?:\\+82\\s?-?\\s?|(?<![0-9]))0?1[016789]\\s?[-–—.)]?\\s?${D}{3,4}\\s?[-–—.]?\\s?\\d{4}(?![0-9])`, 'g'),
    check: (s) => { const n = s.replace(/[^\d*]/g, ''); return n.length >= 10 && n.length <= 12; },
  },
  {
    kind: 'phone',
    re: new RegExp(`(?<![0-9])\\(?0(?:2|[3-6][1-5]|70|50[2-8]?)\\)?\\s?[-–—.)]\\s?${D}{3,4}\\s?[-–—.]\\s?\\d{4}(?![0-9])`, 'g'),
  },
  {
    kind: 'acct',
    re: new RegExp(`(?<![0-9\\-])${D}{2,8}(?:${H}${D}{1,8}){1,4}(?![0-9])`, 'g'),
    check: (s) => {
      const n = s.replace(/[^\d*●xX]/g, '');
      const digits = s.replace(/\D/g, '');
      return n.length >= 10 && n.length <= 16 && digits.length >= 6;
    },
  },
  {
    kind: 'acct',
    re: /(?<![0-9,.])\d{10,14}(?![0-9,.])/g,
  },
];

function luhn(num) {
  let sum = 0, alt = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let n = +num[i];
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n; alt = !alt;
  }
  return sum % 10 === 0;
}

const KIND_LABEL = { rrn: '주민번호', card: '카드', phone: '전화', acct: '계좌' };
export const KIND_NAME = { rrn: '주민·외국인등록번호', card: '카드번호', phone: '전화번호', acct: '계좌번호', name: '성명' };

function piiKey(s) { return s.replace(/[^\d*●xX]/g, ''); }

// ---------- 세션 ----------
export function createSession() {
  return {
    names: new Map(),     // 이름 → { letter, source: 'auto' | 'tap' | 'manual' }
    rejected: new Set(),  // 이름 아님으로 지정
    ignoredPii: new Set(),// 치환 해제한 번호(key)
    nextLetter: 0,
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
  session.names.set(name, { letter: letterOf(session.nextLetter++), source });
}

export function removeName(session, name) {
  session.names.delete(name);
  session.rejected.add(name);
}

export function rejectCandidate(session, name) { session.rejected.add(name); }
export function ignorePii(session, key) { session.ignoredPii.add(key); }

// ---------- 분석 ----------
function findPii(text, session) {
  const sh = shadowDigits(text);
  const spans = [];
  const overlaps = (a, b) => spans.some((s) => a < s.end && b > s.start);
  for (const rule of PII_RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(sh))) {
      let start = m.index, end = m.index + m[0].length;
      // 앞뒤 공백 제거
      while (end > start && /\s/.test(sh[end - 1])) end--;
      while (start < end && /\s/.test(sh[start])) start++;
      const raw = sh.slice(start, end);
      if (rule.check && !rule.check(raw)) continue;
      if (overlaps(start, end)) continue;
      const key = piiKey(raw);
      if (session.ignoredPii.has(key)) continue;
      spans.push({ start, end, kind: rule.kind, key });
    }
  }
  return spans;
}

// 한글 덩어리(run) 목록
function hangulRuns(text) {
  const runs = [];
  const re = /[가-힣]+/g;
  let m;
  while ((m = re.exec(text))) runs.push({ start: m.index, end: m.index + m[0].length, s: m[0] });
  return runs;
}

const startsWithAny = (s, list) => list.find((t) => s.startsWith(t));

function detectNames(text, piiSpans, session) {
  const auto = [];   // {name, pos}
  const weak = [];   // {name, pos}
  const runs = hangulRuns(text);
  const inPii = (i) => piiSpans.some((s) => i >= s.start && i < s.end);

  // 줄 단위로 PII 존재 여부
  const lineHasPii = (pos) => {
    const ls = text.lastIndexOf('\n', pos - 1) + 1;
    let le = text.indexOf('\n', pos); if (le < 0) le = text.length;
    return piiSpans.some((s) => s.start < le && s.end > ls);
  };

  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    if (inPii(run.start)) continue;
    const s = run.s;

    // (1) 라벨 뒤 이름: "성명: 홍길동", "예금주 홍길동"
    let lab = null;
    for (const l of [...LABELS_STRONG, ...LABELS_WEAK]) {
      if (l.includes(' ')) continue;
      if (s === l || (s.endsWith(l) && s.length - l.length <= 2)) { lab = l; break; }
    }
    if (!lab && s === '명' && /성\s+명$/.test(text.slice(Math.max(0, run.end - 5), run.end))) lab = '성명';
    if (lab) {
      const strong = LABELS_STRONG.includes(lab);
      const sep = text.slice(run.end).match(/^[\s:：)\]|·]{0,4}/)[0];
      const next = runs[r + 1];
      if ((strong || sep.length) && next && next.start === run.end + sep.length && !text.slice(run.end, next.start).includes('\n\n')) {
        let cand = next.s;
        for (let k = Math.min(4, cand.length - 1); k >= 2; k--) {
          const rest = cand.slice(k);
          if (startsWithAny(rest, TITLES) || JOSA.includes(rest)) { cand = cand.slice(0, k); break; }
        }
        const ok = plausibleName(cand);
        if (ok) auto.push({ name: cand, pos: next.start });
      }
      continue;
    }



    // (2) 직급·호칭이 붙은 이름: "홍길동과장", "홍길동 과장", "홍길동님"
    let matched = false;
    for (let k = Math.min(4, s.length - 1); k >= 2; k--) {
      const c = s.slice(0, k), rest = s.slice(k);
      if (startsWithAny(rest, TITLES) && plausibleName(c)) {
        // 2글자 이름 + 붙은 호칭은 강한 호칭만 허용
        if (k === 2 && !['님', '씨', '과장', '차장', '부장', '대리', '팀장', '실장', '사원', '주임', '고객님', '선생님'].some((t) => rest.startsWith(t))) continue;
        auto.push({ name: c, pos: run.start });
        matched = true; break;
      }
    }
    if (matched) continue;
    const next = runs[r + 1];
    if (next && next.start === run.end + 1 && text[run.end] === ' ' && startsWithAny(next.s, TITLES)) {
      if (s.length >= 3 && plausibleName(s)) { auto.push({ name: s, pos: run.start }); continue; }
    }

    // (3) 조사가 붙은 이름(애매) : "홍길동이", "홍길동에게"
    for (let k = Math.min(4, s.length - 1); k >= 3; k--) {
      const c = s.slice(0, k), rest = s.slice(k);
      if (JOSA.includes(rest) && plausibleName(c) && weakPrefixOk(c)) { weak.push({ name: c, pos: run.start }); matched = true; break; }
    }
    if (matched) continue;

    // (4) 개인정보가 있는 줄에 홀로 선 이름(애매) : "홍길동 010-1234-5678"
    if (s.length >= 3 && s.length <= 4 && plausibleName(s) && weakPrefixOk(s) && lineHasPii(run.start)) {
      weak.push({ name: s, pos: run.start });
    }
  }
  return { auto, weak };
}

// 문서 전체에서 이름이 쓰인 위치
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

export function analyze(text, session) {
  const pii = findPii(text, session);
  const { auto, weak } = detectNames(text, pii, session);

  // 자동 확정 이름을 등장 순서대로 등록
  auto.sort((a, b) => a.pos - b.pos);
  for (const a of auto) if (!session.rejected.has(a.name)) addName(session, a.name, 'auto');

  const spans = pii.map((p) => ({ ...p, t: 'pii' }));
  const taken = (a, b) => spans.some((s) => a < s.end && b > s.start);

  // 확정 이름: 긴 이름부터
  const confirmed = [...session.names.keys()].sort((a, b) => b.length - a.length);
  for (const n of confirmed) {
    const loose = session.names.get(n).source === 'manual';
    for (const o of occurrences(text, n, loose)) {
      if (taken(o.start, o.end)) continue;
      spans.push({ ...o, t: 'name', name: n });
    }
  }
  // 애매한 후보
  const weakNames = [...new Set(weak.map((w) => w.name))]
    .filter((n) => !session.names.has(n) && !session.rejected.has(n))
    .sort((a, b) => b.length - a.length);
  for (const n of weakNames) {
    for (const o of occurrences(text, n, false)) {
      if (taken(o.start, o.end)) continue;
      spans.push({ ...o, t: 'cand', name: n });
    }
  }

  spans.sort((a, b) => a.start - b.start);

  // 번호 부여(같은 값 = 같은 번호, 등장 순서)
  const counters = { card: 0, phone: 0, acct: 0 };
  const keyLabel = new Map();
  const segments = [];
  const mapping = [];
  let pos = 0;
  for (const sp of spans) {
    if (sp.start > pos) segments.push({ t: 'text', s: text.slice(pos, sp.start) });
    const orig = text.slice(sp.start, sp.end);
    if (sp.t === 'pii') {
      const mk = sp.kind + ':' + sp.key;
      let label = keyLabel.get(mk);
      if (!label) {
        label = sp.kind === 'rrn' ? '[주민번호]' : `[${KIND_LABEL[sp.kind]}${++counters[sp.kind]}]`;
        keyLabel.set(mk, label);
        mapping.push({ kind: sp.kind, label, orig, key: sp.key });
      } else if (sp.kind === 'rrn') {
        mapping.push({ kind: sp.kind, label, orig, key: sp.key });
      }
      segments.push({ t: 'pii', kind: sp.kind, label, orig, key: sp.key });
    } else if (sp.t === 'name') {
      const label = `[성명${session.names.get(sp.name).letter}]`;
      segments.push({ t: 'name', label, orig, name: sp.name });
    } else {
      segments.push({ t: 'cand', orig, name: sp.name });
    }
    pos = sp.end;
  }
  if (pos < text.length) segments.push({ t: 'text', s: text.slice(pos) });

  const nameMap = [...session.names.entries()]
    .filter(([n]) => segments.some((g) => g.t === 'name' && g.name === n))
    .map(([n, v]) => ({ kind: 'name', label: `[성명${v.letter}]`, orig: n, source: v.source }));

  // 같은 주민번호 중복 제거
  const seen = new Set();
  const piiMap = mapping.filter((m) => { const k = m.kind + m.key; if (seen.has(k)) return false; seen.add(k); return true; });

  return { segments, mapping: [...nameMap, ...piiMap], candidates: weakNames.filter((n) => segments.some((g) => g.t === 'cand' && g.name === n)) };
}

export function toPlain(segments) {
  return segments.map((g) => (g.t === 'text' ? g.s : g.t === 'cand' ? g.orig : g.label)).join('');
}
