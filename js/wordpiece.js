// BERT/ELECTRA 방식 WordPiece 토크나이저 (대소문자 유지, 한글 그대로)
// 각 토큰의 원문 위치(start, end)를 함께 돌려줌.

const isCjkIdeo = (cp) =>
  (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2b73f) || (cp >= 0x2b740 && cp <= 0x2b81f) || (cp >= 0x2b820 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0x2f800 && cp <= 0x2fa1f);
const isPunct = (ch, cp) =>
  (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) || /\p{P}/u.test(ch);
const isSpace = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || /\p{Zs}/u.test(ch);
const isControl = (ch, cp) => !(ch === '\t' || ch === '\n' || ch === '\r') && (/\p{Cc}|\p{Cf}/u.test(ch) || cp === 0 || cp === 0xfffd);

export function loadVocab(text) {
  const vocab = new Map();
  text.split('\n').forEach((w, i) => { if (w !== '' || i === 0) vocab.set(w.replace(/\r$/, ''), i); });
  return vocab;
}

// 1) 기본 분리: 공백·문장부호·한자 단위
function basicTokens(text) {
  const out = [];
  let cur = null;
  const flush = () => { if (cur) { out.push(cur); cur = null; } };
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const len = ch.length;
    if (isControl(ch, cp)) { i += len; continue; }
    if (isSpace(ch)) { flush(); i += len; continue; }
    if (isPunct(ch, cp) || isCjkIdeo(cp)) { flush(); out.push({ s: ch, start: i, end: i + len }); i += len; continue; }
    if (!cur) cur = { s: '', start: i, end: i };
    cur.s += ch; cur.end = i + len;
    i += len;
  }
  flush();
  return out;
}

// 2) 어휘 사전 기준으로 잘게 나누기
export function tokenize(vocab, text, unk = '[UNK]') {
  const res = [];
  for (const w of basicTokens(text)) {
    const chars = [...w.s];
    if (chars.length > 100) { res.push({ id: vocab.get(unk), tok: unk, start: w.start, end: w.end }); continue; }
    const pieces = [];
    let st = 0, bad = false;
    // 글자 인덱스 → 원문 위치
    const pos = [];
    let p = w.start;
    for (const c of chars) { pos.push(p); p += c.length; }
    pos.push(w.end);
    while (st < chars.length) {
      let en = chars.length, found = null;
      while (st < en) {
        let sub = chars.slice(st, en).join('');
        if (st > 0) sub = '##' + sub;
        if (vocab.has(sub)) { found = sub; break; }
        en--;
      }
      if (!found) { bad = true; break; }
      pieces.push({ id: vocab.get(found), tok: found, start: pos[st], end: pos[en] });
      st = en;
    }
    if (bad) res.push({ id: vocab.get(unk), tok: unk, start: w.start, end: w.end });
    else res.push(...pieces);
  }
  return res;
}
