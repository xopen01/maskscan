// AI 회사·사람 이름·주소 찾기. 기기 안에서만 실행.
//  - ner: KoELECTRA-small 개체명 인식(회사·사람)
//  - pii: KLUE-RoBERTa 개인정보 인식(사람·주소)
//  - fin: 금융 말뭉치 AI(KF-DeBERTa 학습본, 사람·회사·주소) — 안드로이드 앱에만 들어 있음(용량이 커서)
import { NER_OPTIONS as N, PII_ENABLED, FIN_ENABLED } from '../rules/ner.js';
import { loadVocab, tokenize } from './wordpiece.js';

const abs = (p) => new URL(p, document.baseURI).href;
let initPromise = null;

async function loadModel(ort, name) {
  const [sess, vocabText, labels] = await Promise.all([
    ort.InferenceSession.create(abs(`models/${name}.onnx`), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }),
    fetch(abs(`models/${name}_vocab.txt`)).then((r) => r.text()),
    fetch(abs(`models/${name}_labels.json`)).then((r) => r.json()),
  ]);
  return { name, ort, sess, vocab: loadVocab(vocabText), labels };
}

// 금융 AI를 앱 본체에서 돌리기(새 앱): 화면은 낱말 조각 번호만 넘기고 점수만 받음 → 메모리 적게 씀
let finReq = 0;
const finWait = new Map();
window.__finNative = (id, err, b64) => {
  const w = finWait.get(id); if (!w) return;
  finWait.delete(id);
  if (err) { w.reject(new Error(err)); return; }
  if (b64 == null) { w.resolve(null); return; }
  const bin = atob(b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  w.resolve(new Float32Array(u8.buffer));
};
function finCall(fn, ...args) {
  return new Promise((resolve, reject) => {
    const id = ++finReq;
    finWait.set(id, { resolve, reject });
    window.MaskScanAndroid[fn](id, ...args);
  });
}
function finStatusJson() { try { return JSON.parse(window.MaskScanAndroid.finStatus()); } catch { return {}; } }
function finNativeOk() { return !!window.MaskScanAndroid?.finRun && finStatusJson().native; }

async function loadNativeFin(ort) {
  const [vocabText, labels] = await Promise.all([
    fetch(abs('models/fin_vocab.txt')).then((r) => { if (!r.ok) throw new Error('fin_vocab'); return r.text(); }),
    fetch(abs('models/fin_labels.json')).then((r) => r.json()),
    finCall('finLoad'),
  ]);
  return { name: 'fin', native: true, ort, vocab: loadVocab(vocabText), labels };
}

function finReady() {
  // 새 버전을 받기 전에도 예전 금융 AI가 온전히 있으면 그것을 씀
  try { const st = JSON.parse(window.MaskScanAndroid.finStatus()); return st.state === 'ready' || !!st.usable; } catch { return false; }
}

// 금융 AI를 새로 받았을 때: 다음 판단부터 금융 AI를 쓰도록 다시 불러옴
export function resetNer() {
  initPromise = null;
}

export function initNer() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const ort = window.ort;
    if (!ort) throw new Error('AI 엔진 파일을 불러오지 못했습니다');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = abs('lib/ort/');
    // 안드로이드 앱: 금융 AI 하나로 사람·회사·주소를 모두 찾음. 없거나 실패하면 웹과 같은 두 AI로
    // (금융 AI는 처음 실행 때 내려받음. 아직 없으면 앱에 들어 있는 일반 AI로)
    if (FIN_ENABLED && window.MaskScanAndroid && finReady()) {
      // 불러오는 동안 앱에 알림: 이때 메모리 부족으로 화면이 죽으면 앱이 이 폰에선 금융 AI를 끔
      if (finNativeOk()) {
        try { return [await loadNativeFin(ort)]; } catch (e) { console.error('금융 AI(앱) 불러오기 실패', e); }
      } else try { window.MaskScanAndroid.finLoading?.(true); return [await loadModel(ort, 'fin')]; }
      catch (e) { console.error('금융 AI 불러오기 실패', e); }
      finally { window.MaskScanAndroid.finLoading?.(false); }
    }
    const [ner, pii] = await Promise.all([
      loadModel(ort, 'ner'),
      // 개인정보 모델은 실패해도 기존 모델만으로 계속
      PII_ENABLED ? loadModel(ort, 'pii').catch((e) => { console.error(e); return null; }) : null,
    ]);
    return [ner, pii].filter(Boolean);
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
  let lg;
  if (m.native) lg = await finCall('finRun', Array.from(inp, (x) => Number(x)).join(','));
  else {
    const T = m.ort.Tensor;
    const feed = { input_ids: new T('int64', inp, [1, n]), attention_mask: new T('int64', att, [1, n]) };
    if (m.sess.inputNames.includes('token_type_ids')) feed.token_type_ids = new T('int64', typ, [1, n]);
    const out = await m.sess.run(feed);
    lg = out.logits.data;
  }
  const C = m.labels.length;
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

// 한 모델로 읽어 개체 구간 목록 만들기
async function runModel(m, out, toks) {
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
  return ents;
}

// (안드로이드 앱에 개인정보 AI 파일은 들어 있지 않음 → 불러오기 실패는 무시)
// 결과: [{ type: 'PS' | 'OG' | 'AD', name, conf, pos, src: 'ner' | 'pii' | 'fin' }]
//  (같은 모델·종류·이름은 가장 높은 확신도 하나)
export async function findEntities(text) {
  const models = await initNer();
  const { out, map } = joinLines(text);
  const best = new Map();
  for (const m of models) {
    const toks = tokenize(m.vocab, out);
    if (!toks.length) continue;
    const want = { pii: ['PS', 'AD'], ner: ['PS', 'OG'], fin: ['PS', 'OG', 'AD'] }[m.name] || ['PS', 'OG'];
    for (const e of await runModel(m, out, toks)) {
      if (!want.includes(e.type)) continue;
      let end = e.end;
      if (e.type === 'OG') while (end < out.length && /[가-힣A-Za-z0-9]/.test(out[end])) end++;   // 낱말 끝까지
      let name = out.slice(e.start, end).trim();
      if (e.type === 'AD') name = name.replace(/[\s,.(]+$/, '');
      if (name.length < 2) continue;
      const conf = e.ps.reduce((a, b) => a + b, 0) / e.ps.length;
      const k = m.name + ':' + e.type + ':' + name;
      if (!best.has(k) || best.get(k).conf < conf) best.set(k, { type: e.type, name, conf, pos: map[e.start], src: m.name });
    }
  }
  return [...best.values()];
}
