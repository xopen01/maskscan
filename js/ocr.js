// 글자 인식: 이미지 보정 + Tesseract(한글). 모든 파일은 같은 사이트에서만 불러옴.

const abs = (p) => new URL(p, document.baseURI).href;
const MAX_SIDE = 2800;

let workerPromise = null;
let progressCb = null;

export function initOcr() {
  if (workerPromise) return workerPromise;
  workerPromise = (async () => {
    const w = await window.Tesseract.createWorker('kor', 1, {
      workerPath: abs('lib/worker.min.js'),
      corePath: abs('lib/core'),
      langPath: abs('lang'),
      gzip: true,
      cacheMethod: 'none',          // 브라우저 저장소에 모델을 남기지 않음
      logger: (m) => progressCb && progressCb(m),
      errorHandler: (e) => console.error(e),
    });
    await w.setParameters({ preserve_interword_spaces: '1' });
    return w;
  })();
  workerPromise.catch(() => { workerPromise = null; });
  return workerPromise;
}

// ---------- 이미지 보정 ----------
function boxBlur(src, w, h, r) {
  // 적분영상으로 평균 필터
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

export async function preprocess(blob, mode) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  let w = bmp.width, h = bmp.height;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  w = Math.round(w * scale); h = Math.round(h * scale);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;

  // 흑백
  let g = new Float32Array(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

  // 어두운 화면(흰 글자) 자동 반전
  let sum = 0;
  for (let j = 0; j < g.length; j += 7) sum += g[j];
  if (sum / Math.ceil(g.length / 7) < 100) for (let j = 0; j < g.length; j++) g[j] = 255 - g[j];

  // 모니터: 화면 줄무늬(모아레) 완화
  if (mode === 'screen') g = boxBlur(boxBlur(g, w, h, 1), w, h, 1);

  // 조명 얼룩·그림자 제거: 배경 추정치로 나누기 (축소해서 계산)
  const k = 4, sw = Math.ceil(w / k), sh = Math.ceil(h / k);
  const small = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    // 블록 내 최댓값(배경=밝은 쪽)
    let m = 0;
    for (let yy = y * k; yy < Math.min(h, y * k + k); yy++) for (let xx = x * k; xx < Math.min(w, x * k + k); xx++) {
      const v = g[yy * w + xx]; if (v > m) m = v;
    }
    small[y * sw + x] = m;
  }
  const bg = boxBlur(small, sw, sh, Math.max(4, Math.round(Math.min(sw, sh) / 30)));
  const norm = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const b = Math.max(30, bg[Math.min(sh - 1, (y / k) | 0) * sw + Math.min(sw - 1, (x / k) | 0)]);
    norm[y * w + x] = Math.min(255, (g[y * w + x] / b) * 255);
  }

  // 대비 늘리기(하위 1% ~ 배경)
  const hist = new Uint32Array(256);
  for (let j = 0; j < norm.length; j++) hist[norm[j] | 0]++;
  let lo = 0, acc = 0;
  const cut = norm.length * 0.01;
  while (lo < 255 && (acc += hist[lo]) < cut) lo++;
  const hi = 235;
  const range = Math.max(20, hi - lo);
  for (let i = 0, j = 0; j < norm.length; i += 4, j++) {
    let v = ((norm[j] - lo) / range) * 255;
    v = v < 0 ? 0 : v > 255 ? 255 : v;
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export async function recognize(blob, mode, onProgress) {
  const worker = await initOcr();
  const canvas = await preprocess(blob, mode);
  progressCb = onProgress;
  try {
    const { data } = await worker.recognize(canvas);
    return cleanText(data.text || '');
  } finally {
    progressCb = null;
    canvas.width = canvas.height = 0; // 메모리 해제
  }
}

// 한글 사이 불필요한 공백 정리 등 가벼운 후처리
function cleanText(t) {
  return t
    .replace(/\r/g, '')
    .replace(/[ \t]{4,}[|ㅣlI1!]?[ \t]*$/gm, '')   // 줄 끝 테두리 잡티
    .replace(/^[ \t]*[|ㅣ][ \t]*$/gm, '')          // 잡티만 있는 줄
    .replace(/[ \t]{3,}/g, '  ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function setProgressHandler(fn) { progressCb = fn; }
