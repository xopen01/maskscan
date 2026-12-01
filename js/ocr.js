// 글자 인식: 이미지 보정 + Tesseract(한글, 영문은 2단계로 보완).
// 모든 파일은 같은 사이트에서만 불러오며, 결과는 메모리에만 둡니다.

import { OCR_OPTIONS as O } from '../rules/ocr.js';

const abs = (p) => new URL(p, document.baseURI).href;
const HANGUL = /[가-힣]/;

let korPromise = null;
let engPromise = null;
let progressCb = null;

function makeWorker(lang, withLogger = true) {
  return window.Tesseract.createWorker(lang, 1, {
    workerPath: abs('lib/worker.min.js'),
    corePath: abs('lib/core'),
    langPath: abs('lang'),
    gzip: true,
    cacheMethod: 'none',          // 브라우저 저장소에 모델을 남기지 않음
    logger: withLogger ? (m) => progressCb && progressCb(m) : () => {},
    errorHandler: (e) => console.error(e),
  });
}

export function initOcr() {
  if (korPromise) return korPromise;
  korPromise = (async () => {
    const w = await makeWorker('kor');
    await w.setParameters({ preserve_interword_spaces: '1' });
    return w;
  })();
  korPromise.catch(() => { korPromise = null; });
  return korPromise;
}

function initEng() {
  if (engPromise) return engPromise;
  engPromise = (async () => {
    const w = await makeWorker('eng', false);
    return w;
  })();
  engPromise.catch(() => { engPromise = null; });
  return engPromise;
}

// ---------- 이미지 보정 ----------
function boxBlur3(src, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          s += src[yy * w + xx]; n++;
        }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

// 흑백 변환 + 어두운 화면 반전 + (모니터) 줄무늬 완화. 나머지는 엔진에 맡김.
export async function preprocess(blob, mode) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  let w = bmp.width, h = bmp.height;
  const scale = Math.min(1, O.maxSide / Math.max(w, h));
  w = Math.round(w * scale); h = Math.round(h * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;

  let g = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0, j = 0; j < g.length; i += 4, j++) { g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; sum += g[j]; }
  const invert = sum / g.length < 100;           // 어두운 바탕(흰 글자)
  if (mode === 'screen') g = boxBlur3(boxBlur3(g, w, h), w, h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) {
    const v = invert ? 255 - g[j] : g[j];
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- 인식 ----------
const cleanSpaces = (s) => s.replace(/[ \t]+/g, ' ').trim();
const JUNK = /^[_|ㅣ\\:;'"`~^.,·、\-ㄱ-ㅎㅏ-ㅣ]+$/;   // 홀로 선 기호·낱자모
const lowNoHangul = (wd, limit) => JUNK.test(wd.text) || (!HANGUL.test(wd.text) && wd.confidence < limit);



// 조각 이미지 흑백 이진화(Otsu)
function binarize(c) {
  const x = c.getContext('2d', { willReadFrequently: true });
  const im = x.getImageData(0, 0, c.width, c.height), d = im.data;
  const hist = new Array(256).fill(0);
  for (let i = 0; i < d.length; i += 4) hist[d[i]]++;
  const total = d.length / 4;
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; th = t; }
  }
  for (let i = 0; i < d.length; i += 4) { const v = d[i] > th ? 255 : 0; d[i] = d[i + 1] = d[i + 2] = v; }
  x.putImageData(im, 0, 0);
}

// 영문 2단계: 의심 단어만 영어 모델로 다시 읽기
async function retryLatin(canvas, words, lb) {
  const targets = words.filter((wd) => !HANGUL.test(wd.text) && /[A-Za-z0-9]/.test(wd.text) && wd.confidence < O.retryMaxConf)
    .slice(0, O.retryMaxWords);
  if (!targets.length) return;
  const eng = await initEng();
  for (const wd of targets) {
    const b = wd.bbox;
    // 세로 범위는 줄 높이 기준(단어 상자가 윗줄까지 걸치는 경우 방지)
    const ly0 = Math.max(b.y0, lb.y0), ly1 = Math.min(b.y1, lb.y1);
    const lh = Math.max(8, ly1 - ly0);
    const padY = Math.round(lh * 0.15), padX = padY;
    const x0 = Math.max(0, b.x0 - padX), y0 = Math.max(0, ly0 - padY);
    const cw = Math.min(canvas.width - x0, b.x1 - b.x0 + padX + 1);   // 오른쪽은 옆 글자가 섞이지 않게 거의 붙여 자름
    const ch = Math.min(canvas.height - y0, lh + padY * 2);
    if (cw < 4 || ch < 4) continue;
    const cc = document.createElement('canvas');
    // 작은 조각은 2배로 키워서 읽기
    const k = ch < 40 ? 2 : 1;
    cc.width = cw * k; cc.height = ch * k;
    const cx = cc.getContext('2d');
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, cc.width, cc.height);
    cx.drawImage(canvas, x0, y0, cw, ch, 0, 0, cw * k, ch * k);
    try {
      // 한 줄(7) → 한 단어(8) → 흑백 이진화 후 한 줄 순서로 시도
      let good = [];
      for (const [psm, bin] of [['7', false], ['8', false], ['7', true]]) {
        if (bin) binarize(cc);
        await eng.setParameters({ tessedit_pageseg_mode: psm });
        const { data } = await eng.recognize(cc, {}, { blocks: true });
        const ew = [];
        for (const bl of data.blocks || []) for (const p of bl.paragraphs) for (const l of p.lines) for (const x of l.words) ew.push(x);
        good = ew.filter((x) => x.confidence >= 30 && /[A-Za-z0-9]/.test(x.text));
        if (good.length) break;
      }
      if (!good.length) continue;
      let text = good.map((x) => x.text).join(' ').replace(/[^\w)(\][.,&%'"/:-]+$/, '');
      // 원래 단어가 여는 괄호로 끝나면, 영어 결과도 괄호 뒤(옆 한글을 잘못 읽은 부분)를 버림
      if (/[(\[]$/.test(wd.orig) && text.includes('(')) text = text.slice(0, text.lastIndexOf('(') + 1);
      if (/[)\]]$/.test(wd.orig) && text.includes(')')) text = text.slice(0, text.lastIndexOf(')') + 1);
      const conf = good.reduce((s, x) => s + x.confidence, 0) / good.length;
      if (/[A-Za-z]/.test(text) && conf >= wd.confidence + O.retryMargin) wd.text = text;
    } catch { /* 다시 읽기 실패 시 원래 결과 유지 */ }
    cc.width = cc.height = 0;
  }
}

// 결과: { lines: [{ text, keep, conf, para }] }  para=true 면 앞에 빈 줄
export async function recognize(blob, mode, onProgress) {
  const worker = await initOcr();
  const canvas = await preprocess(blob, mode);
  progressCb = onProgress;
  try {
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    const out = [];
    for (const bl of data.blocks || []) {
      for (const p of bl.paragraphs) {
        let first = true;
        for (const l of p.lines) {
          const keep = l.confidence >= O.lineMinConf;
          let text = cleanSpaces(l.text);
          if (keep) {
            const words = l.words.map((x) => ({ text: x.text, orig: x.text, confidence: x.confidence, bbox: x.bbox }));
            // 줄 앞뒤 잡티 떼기
            while (words.length && lowNoHangul(words[0], O.edgeWordMinConf)) {
              const wd = words.shift();
              if (text.startsWith(wd.orig)) text = text.slice(wd.orig.length).trimStart();
            }
            while (words.length && lowNoHangul(words[words.length - 1], O.edgeWordMinConf)) {
              const wd = words.pop();
              if (text.endsWith(wd.orig)) text = text.slice(0, -wd.orig.length).trimEnd();
            }
            // 영문 다시 읽기 → 바뀐 단어만 줄 안에서 교체
            await retryLatin(canvas, words, l.bbox);
            for (const wd of words) if (wd.text !== wd.orig) text = text.replace(wd.orig, wd.text);
          }
          if (!text) continue;
          out.push({ text, keep, conf: Math.round(l.confidence), para: first && out.length > 0 });
          first = false;
        }
      }
    }
    return { lines: out };
  } finally {
    progressCb = null;
    canvas.width = canvas.height = 0; // 메모리 해제
  }
}

// 종이에서 줄이 바뀐 자리를 문단 단위로 이어 붙임
//  - 문장 끝(. ? ! :), 다음 줄이 번호·기호·"항목:"으로 시작, 짧은 줄(제목·머리글) 뒤에서는 줄을 유지
//  - 한글끼리는 붙여 쓰고(한글 문서는 글자 단위로 줄이 바뀜), 영문·숫자·문장부호 사이는 띄어 씀
const LIST_START = /^(\d{1,2}[.)]\s|[가-하][.)]\s*[^\s.]|\(\d{1,2}\)|\([가-하]\)|[①-⑳]|[-•·※□■○●▶◆▷☞]|---\s)/;
const LABEL_START = /^[가-힣A-Za-z0-9 ]{1,10}\s?:/;
const SENT_END = /[.?!:;。」』”"]$|[다음함됨임요]\.?$/;

function shouldBreak(cur, next, typical) {
  if (O.reflow === false) return true;
  if (/[.?!:;。]$/.test(cur)) return true;                 // 문장부호로 끝남
  if (LIST_START.test(next) || LABEL_START.test(next)) return true;   // 다음 줄이 새 항목
  if (cur.length < typical * O.reflowShortLine) return SENT_END.test(cur) || LABEL_START.test(cur);   // 짧은 줄: 문장 끝·항목이면 유지
  return false;
}

// 다음 줄이 조사로 시작하면 앞 단어에 붙임: "외부인 / 에게 유출" → "외부인에게 유출"
const JOSA_START = /^(을|를|에|에게|에서|에는|에도|으로|으며|은|는|의|와|과|가|이|도|로)(?=[\s,.)]|$)/;
const SPACE_AFTER = new RegExp(`(${O.reflowSpaceAfter.trim().split(/\s+/).join('|')})$`);
const SPACE_WORDS = new Set(O.reflowSpaceWords.trim().split(/\s+/));

function joinPair(a, b) {
  const x = a[a.length - 1], y = b[0];
  if (!/[가-힣]/.test(x) || !/[가-힣]/.test(y)) return a + ' ' + b;    // 영문·숫자·문장부호 사이는 띄움
  if (JOSA_START.test(b)) return a + b;
  const lastWord = a.slice(a.lastIndexOf(' ') + 1);
  // 앞 줄 끝이 "~으로/~에서/~하며/~을"처럼 낱말이 끝나는 모양이면 띄움, 아니면 낱말 중간으로 보고 붙임
  if (lastWord.length >= 2 && SPACE_AFTER.test(lastWord)) return a + ' ' + b;
  if (SPACE_WORDS.has(lastWord)) return a + ' ' + b;              // 및·등·또는 같은 홀로 쓰는 말
  return a + b;
}

export function linesToText(lines) {
  const kept = lines.filter((l) => l.keep);
  const lens = kept.map((l) => l.text.length).sort((a, b) => a - b);
  const typical = lens.length ? lens[Math.floor(lens.length * 0.75)] : 0;   // 보통 줄 길이(긴 쪽 기준)
  let s = '';
  let prev = null;
  for (const l of kept) {
    if (prev === null) s = l.text;
    else if (l.para) s += '\n\n' + l.text;
    else if (shouldBreak(prev, l.text, typical)) s += '\n' + l.text;
    else s = joinPair(s, l.text);
    prev = l.text;
  }
  return s;
}

export function setProgressHandler(fn) { progressCb = fn; }
