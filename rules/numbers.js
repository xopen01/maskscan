// ============================================================
//  번호 규칙 (주민·외국인등록번호, 카드, 전화, 계좌)
//  - 위에서부터 순서대로 적용합니다. 먼저 잡힌 구간은 뒤 규칙이 건드리지 않습니다.
//  - 계좌는 범위가 가장 넓어서 맨 뒤에 둡니다.
//  - 새 종류 추가: 아래 KINDS 에 이름/기호를 넣고, RULES 에 규칙을 추가하세요.
//  - 고친 뒤에는 check.html 을 열어 통과/실패를 확인하세요.
// ============================================================

// 종류별 치환 기호
//   numbered: true  → [계좌1] [계좌2] … (같은 번호는 같은 기호)
//   numbered: false → 항상 같은 기호
export const KINDS = {
  rrn:   { label: '주민번호', numbered: false, title: '주민·외국인등록번호' },
  card:  { label: '카드',     numbered: true,  title: '카드번호' },
  phone: { label: '전화',     numbered: true,  title: '전화번호' },
  acct:  { label: '계좌',     numbered: true,  title: '계좌번호' },
  addr:  { label: '주소',     numbered: true,  title: '주소' },   // 규칙 없음: 개인정보 AI가 찾음(rules/ner.js)
};

// 정규식 조각
const D = '[\\d*●xX]';          // 숫자 또는 가림 문자(*, ●, x)
const H = '\\s?[-–—~]\\s?';      // 하이픈류(앞뒤 공백 허용)

// 카드번호 검증식(룬 체크)
function luhn(num) {
  let sum = 0, alt = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let n = +num[i];
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n; alt = !alt;
  }
  return sum % 10 === 0;
}

// kind: 위 KINDS 의 키 / re: 정규식 / check: 추가 확인(선택)
export const RULES = [
  {
    note: '주민·외국인등록번호 (하이픈 또는 공백 구분, 뒷자리 가림 포함)',
    kind: 'rrn',
    re: new RegExp(`(?<![0-9])\\d{6}(?:${H}|\\s)[1-8*●]${D}{6}[*●]?(?![0-9])`, 'g'),
  },
  {
    note: '주민번호 13자리 붙여쓰기 (앞 6자리가 생년월일 형태일 때만)',
    kind: 'rrn',
    re: /(?<![0-9])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[1-8]\d{6}(?![0-9])/g,
  },
  {
    note: '카드번호 4-4-4-4 (또는 4-6-5)',
    kind: 'card',
    re: new RegExp(`(?<![0-9])\\d{4}(?:[-–— ]${D}{4}){2}[-–— ]${D}{3,4}(?![0-9])|(?<![0-9])\\d{4}[-–— ]${D}{6}[-–— ]${D}{5}(?![0-9])`, 'g'),
  },
  {
    note: '카드번호 16자리 붙여쓰기 (검증식 통과할 때만)',
    kind: 'card',
    re: /(?<![0-9])\d{16}(?![0-9])/g,
    check: (s) => luhn(s.replace(/\D/g, '')),
  },
  {
    note: '휴대전화 010·011·016~019 (+82 포함)',
    kind: 'phone',
    re: new RegExp(`(?:\\+82\\s?-?\\s?|(?<![0-9]))0?1[016789]\\s?[-–—.)]?\\s?${D}{3,4}\\s?[-–—.]?\\s?\\d{4}(?![0-9])`, 'g'),
    check: (s) => { const n = s.replace(/[^\d*]/g, ''); return n.length >= 10 && n.length <= 12; },
  },
  {
    note: '유선전화 02·031~064·070·050X (구분자 필수)',
    kind: 'phone',
    re: new RegExp(`(?<![0-9])\\(?0(?:2|[3-6][1-5]|70|50[2-8]?)\\)?\\s?[-–—.)]\\s?${D}{3,4}\\s?[-–—.]\\s?\\d{4}(?![0-9])`, 'g'),
  },
  {
    note: '계좌번호 하이픈 구분 (숫자 합계 10~16자리)',
    kind: 'acct',
    re: new RegExp(`(?<![0-9\\-])${D}{2,8}(?:${H}${D}{1,8}){1,4}(?![0-9])`, 'g'),
    check: (s) => {
      const n = s.replace(/[^\d*●xX]/g, '');
      const digits = s.replace(/\D/g, '');
      return n.length >= 10 && n.length <= 16 && digits.length >= 6;
    },
  },
  {
    note: '계좌번호 10~14자리 붙여쓰기 (쉼표·소수점 붙은 금액은 제외)',
    kind: 'acct',
    re: /(?<![0-9,.])\d{10,14}(?![0-9,.])/g,
  },
];

// OCR이 숫자를 영문자로 잘못 읽는 경우 보정 (숫자 옆에 있을 때만)
export const DIGIT_LOOKALIKES = { O: '0', o: '0', D: '0', I: '1', l: '1', '|': '1', '!': '1' };
