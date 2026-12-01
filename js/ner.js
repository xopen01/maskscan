// AI 회사·사람 이름 찾기(KoELECTRA-small 개체명 인식). 기기 안에서만 실행.
import { NER_OPTIONS as N } from '../rules/ner.js';
import { loadVocab, tokenize } from './wordpiece.js';

const abs = (p) => new URL(p, document.baseURI).href;
let initPromise = null;

export function initNer() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const ort = window.ort;
    if (!ort) throw new Error('AI 엔진 파일을 불러오지 못했습니다');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = abs('lib/ort/');
    const [sess, vocabText, labels] = await Promise.all([
      ort.InferenceSession.create(abs('models/ner.onnx'), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }),
      fetch(abs('models/ner_vocab.txt')).then((r) => r.text()),
      fetch(abs('models/ner_labels.json')).then((r) => r.json()),
    ]);
    return { ort, sess, vocab: loadVocab(vocabText), labels };
  })();
  initPromise.catch(() => { initPromise = null; });
  return initPromise;
}

const isWordCh = (ch) => !!ch && /[가-힣A-Za-z0-9&·]/.test(ch);

// 줄바꿈으로 갈라진 단어를 이어 붙인 문장 + 원래 위치 대응표
function joinLines(text) {
  let out = '';
  const map = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n' && isWordCh(text[i - 1]) && isWordCh(text[i + 1])) {
      if (/[A-Za-z]/.test(text[i - 1]) && /[A-Za-z]/.test(text[i + 1])) { map.push(i); out += ' '; }
      continue;
    }
    map.push(i); out += text[i] === '\n' ? ' ' : text[i];
  }
  return { out, map };
}

async function runWindow(m, ids) {
  const n = ids.length + 2;
  const inp = new BigInt64Array(n), att = new BigInt64Array(n).fill(1n), typ = new BigInt64Array(n);
  inp[0] = BigInt(m.vocab.get('[CLS]'));
  ids.forEach((id, i) => { inp[i + 1] = BigInt(id); });
  inp[n - 1] = BigInt(m.vocab.get('[SEP]'));
  const T = m.ort.Tensor;
  const out = await m.sess.run({
    input_ids: new T('int64', inp, [1, n]),
    attention_mask: new T('int64', att, [1, n]),
    token_type_ids: new T('int64', typ, [1, n]),
  });
  const lg = out.logits.data, C = m.labels.length;
  const res = [];
  for (let t = 1; t < n - 1; t++) {
    let bi = 0, bv = -Infinity, sum = 0;
    const o = t * C;
    for (let k = 0; k < C; k++) if (lg[o + k] > bv) { bv = lg[o + k]; bi = k; }
    for (let k = 0; k < C; k++) sum += Math.exp(lg[o + k] - bv);
    res.push({ label: m.labels[bi], p: 1 / sum });
  }
  return res;
}

// 결과: [{ type: 'PS' | 'OG', name, conf }]  (같은 이름은 가장 높은 확신도 하나)
export async function findEntities(text) {
  const m = await initNer();
  const { out, map } = joinLines(text);
  const toks = tokenize(m.vocab, out);
  if (!toks.length) return [];

  // 길면 겹치게 나눠 읽기
  const preds = new Array(toks.length);
  const step = N.maxTokens - N.overlap;
  for (let s = 0; s < toks.length; s += step) {
    const win = toks.slice(s, s + N.maxTokens);
    const r = await runWindow(m, win.map((t) => t.id));
    r.forEach((x, i) => {
      const gi = s + i;
      // 겹친 구간은 창 가운데 쪽 결과를 우선
      if (!preds[gi] || i >= N.overlap / 2) preds[gi] = x;
    });
    if (s + N.maxTokens >= toks.length) break;
  }

  // B/I 태그 묶기 (붙어 있는 같은 종류는 하나로)
  const ents = [];
  let cur = null;
  toks.forEach((t, i) => {
    const { label, p } = preds[i];
    const type = label === 'O' ? null : label.slice(2);
    const contiguous = cur && cur.type === type && (label.startsWith('I-') || t.start === cur.end);
    if (type && contiguous) { cur.end = t.end; cur.ps.push(p); }
    else {
      if (cur) ents.push(cur);
      cur = type ? { type, start: t.start, end: t.end, ps: [p] } : null;
    }
  });
  if (cur) ents.push(cur);

  const best = new Map();
  for (const e of ents) {
    if (e.type !== 'PS' && e.type !== 'OG') continue;
    let end = e.end;
    if (e.type === 'OG') while (end < out.length && /[가-힣A-Za-z0-9]/.test(out[end])) end++;   // 낱말 끝까지
    const name = out.slice(e.start, end).trim();
    if (name.length < 2) continue;
    const conf = e.ps.reduce((a, b) => a + b, 0) / e.ps.length;
    const k = e.type + ':' + name;
    if (!best.has(k) || best.get(k).conf < conf) best.set(k, { type: e.type, name, conf, pos: map[e.start] });
  }
  return [...best.values()];
}
