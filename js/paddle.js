// AI 글자 인식(PaddleOCR PP-OCRv5: 위치 찾기 + 한국어·영문 인식)
// onnxruntime-web 으로 기기 안에서만 실행. 모든 파일은 같은 사이트에서 불러옴.

import { AI_OPTIONS as A } from '../rules/ocr.js';

const abs = (p) => new URL(p, document.baseURI).href;
let initPromise = null;

export function initAi() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const ort = window.ort;
    if (!ort) throw new Error('AI 엔진 파일을 불러오지 못했습니다');
    ort.env.wasm.numThreads = 1;               // 별도 서버 설정 없이 동작하도록 단일 스레드
    ort.env.wasm.wasmPaths = abs('lib/ort/');
    const opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const [det, rec, dictText] = await Promise.all([
      ort.InferenceSession.create(abs('models/det.onnx'), opt),
      ort.InferenceSession.create(abs('models/rec.onnx'), opt),
      fetch(abs('models/rec_dict.txt'), { cache: 'no-store' }).then((r) => r.text()),
    ]);
    const chars = ['', ...dictText.split('\n'), ' '];   // 0 = 공백(blank)
    return { ort, det, rec, chars };
  })();
  initPromise.catch(() => { initPromise = null; });
  return initPromise;
}

// ---------- 이미지 ----------
async function loadSource(blob, mode) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const s = Math.min(1, A.maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (mode === 'screen') ctx.filter = `blur(${A.screenBlurPx}px)`;   // 모니터 줄무늬 완화
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

// 캔버스 → [1,3,H,W] (BGR 순서, 모델 학습 방식과 동일)
function toTensor(ort, ctx, w, h, mean, std) {
  const d = ctx.getImageData(0, 0, w, h).data;
  const n = w * h, f = new Float32Array(3 * n);
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    f[j] = (d[i + 2] / 255 - mean[0]) / std[0];          // B
    f[n + j] = (d[i + 1] / 255 - mean[1]) / std[1];      // G
    f[2 * n + j] = (d[i] / 255 - mean[2]) / std[2];      // R
  }
  return new ort.Tensor('float32', f, [1, 3, h, w]);
}

// ---------- 1) 글자 위치 찾기 ----------
async function detect(m, src) {
  const W = src.width, H = src.height;
  const r = A.detLongSide / Math.max(W, H);
  const nw = Math.max(32, Math.round((W * r) / 32) * 32), nh = Math.max(32, Math.round((H * r) / 32) * 32);
  const c = document.createElement('canvas'); c.width = nw; c.height = nh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, nw, nh);
  const x = toTensor(m.ort, ctx, nw, nh, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  const out = await m.det.run({ x });
  const prob = Object.values(out)[0].data;     // [1,1,nh,nw]
  c.width = c.height = 0;

  // 연결된 영역 찾기
  const lab = new Int32Array(nw * nh);
  const boxes = [];
  const stack = [];
  let cur = 0;
  for (let p0 = 0; p0 < prob.length; p0++) {
    if (prob[p0] <= A.detThresh || lab[p0]) continue;
    cur++;
    const pix = [];
    let sum = 0;
    stack.push(p0); lab[p0] = cur;
    while (stack.length) {
      const p = stack.pop();
      pix.push(p); sum += prob[p];
      const x0 = p % nw, y0 = (p / nw) | 0;
      if (x0 > 0 && !lab[p - 1] && prob[p - 1] > A.detThresh) { lab[p - 1] = cur; stack.push(p - 1); }
      if (x0 < nw - 1 && !lab[p + 1] && prob[p + 1] > A.detThresh) { lab[p + 1] = cur; stack.push(p + 1); }
      if (y0 > 0 && !lab[p - nw] && prob[p - nw] > A.detThresh) { lab[p - nw] = cur; stack.push(p - nw); }
      if (y0 < nh - 1 && !lab[p + nw] && prob[p + nw] > A.detThresh) { lab[p + nw] = cur; stack.push(p + nw); }
    }
    if (pix.length < 10) continue;
    const score = sum / pix.length;
    if (score < A.detBoxThresh) continue;
    // 주축 방향(기울기) 계산 후 회전 사각형
    let mx = 0, my = 0;
    for (const p of pix) { mx += p % nw; my += (p / nw) | 0; }
    mx /= pix.length; my /= pix.length;
    let cxx = 0, cyy = 0, cxy = 0;
    for (const p of pix) { const dx = p % nw - mx, dy = ((p / nw) | 0) - my; cxx += dx * dx; cyy += dy * dy; cxy += dx * dy; }
    let th = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const cs = Math.cos(th), sn = Math.sin(th);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pix) {
      const dx = p % nw - mx, dy = ((p / nw) | 0) - my;
      const u = dx * cs + dy * sn, v = -dx * sn + dy * cs;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    let bw = u1 - u0, bh = v1 - v0;          // 외곽선 기준(픽셀 중심 간 거리)
    if (Math.min(bw, bh) < 3) continue;
    const ccx = mx + cs * (u0 + u1) / 2 - sn * (v0 + v1) / 2;
    const ccy = my + sn * (u0 + u1) / 2 + cs * (v0 + v1) / 2;
    const dd = (bw * bh * A.unclipRatio) / (2 * (bw + bh));   // 글자 영역 넓히기
    bw += 2 * dd; bh += 2 * dd;
    if (bh > bw * 1.5) continue;                              // 세로쓰기는 제외
    const sx = W / nw, sy = H / nh;
    boxes.push({ cx: ccx * sx, cy: ccy * sy, w: bw * sx, h: bh * sy, th, score });
  }
  return boxes;
}

// ---------- 2) 글자 읽기 ----------
async function recognizeBox(m, src, b) {
  const tw = Math.max(16, Math.min(3200, Math.ceil((48 * b.w) / b.h)));
  const c = document.createElement('canvas'); c.width = tw; c.height = 48;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, tw, 48);
  ctx.translate(tw / 2, 24);
  ctx.scale(tw / b.w, 48 / b.h);
  ctx.rotate(-b.th);
  ctx.drawImage(src, -b.cx, -b.cy);
  const x = toTensor(m.ort, ctx, tw, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
  c.width = c.height = 0;
  const out = Object.values(await m.rec.run({ x }))[0];
  const [, T, C] = out.dims;
  const d = out.data;
  let s = '', prev = -1, sum = 0, n = 0;
  for (let t = 0; t < T; t++) {
    let bi = 0, bv = -Infinity;
    for (let k = 0, o = t * C; k < C; k++) if (d[o + k] > bv) { bv = d[o + k]; bi = k; }
    if (bi !== prev && bi !== 0) { s += m.chars[bi] || ''; sum += bv; n++; }
    prev = bi;
  }
  return { text: s, conf: n ? sum / n : 0 };
}

// 문장부호 뒤 띄어쓰기 복원 (모델이 쉼표·마침표 뒤 공백을 자주 빠뜨림)
const fixSpacing = (t) => t.replace(/([가-힣0-9)」』”"])([,.:])(?=[가-힣(\[“"])/g, '$1$2 ').replace(/([가-힣])([,.])(?=\d)/g, '$1$2 ').replace(/\s+/g, ' ').trim();

// 결과: { lines: [{ text, keep, conf, para }] }  (기존 엔진과 같은 형식)
export async function recognizeAi(blob, mode, onProgress) {
  const m = await initAi();
  const src = await loadSource(blob, mode);
  try {
    onProgress?.({ status: 'recognizing text', progress: 0.02 });
    const boxes = await detect(m, src);
    const items = [];
    for (let i = 0; i < boxes.length; i++) {
      const r = await recognizeBox(m, src, boxes[i]);
      if (r.text.trim()) items.push({ ...boxes[i], ...r });
      onProgress?.({ status: 'recognizing text', progress: 0.05 + (0.95 * (i + 1)) / boxes.length });
    }
    // 같은 줄끼리 묶기
    items.sort((a, b) => a.cy - b.cy);
    const lines = [];
    for (const it of items) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(it.cy - last.cy) < Math.min(it.h, last.h) * 0.5) { last.items.push(it); last.cy = (last.cy + it.cy) / 2; }
      else lines.push({ cy: it.cy, h: it.h, items: [it] });
    }
    const hs = lines.map((l) => l.h).sort((a, b) => a - b);
    const medH = hs[hs.length >> 1] || 20;
    const out = [];
    let prevCy = null;
    for (const l of lines) {
      l.items.sort((a, b) => a.cx - b.cx);
      const conf = l.items.reduce((s, x) => s + x.conf * x.text.length, 0) / l.items.reduce((s, x) => s + x.text.length, 0);
      const raw = l.items.map((x) => x.text).join('');
      const meaningful = (raw.match(/[가-힣A-Za-z0-9]/g) || []).length / Math.max(1, raw.replace(/\s/g, '').length);
      const hasHangul = /[가-힣]/.test(raw);
      // 잡음 판정: 확신도 낮음 / 한글 없이 확신도 애매 / 기호 위주
      const keep = conf >= A.lineMinConf && (hasHangul || conf >= A.noHangulMinConf) && meaningful >= A.minTextRatio;
      const text = fixSpacing(l.items.map((x) => x.text).join(' '));
      out.push({ text, keep, conf: Math.round(conf * 100), para: prevCy !== null && keep && l.cy - prevCy > medH * A.paraGap });
      if (keep) prevCy = l.cy;
    }
    return { lines: out };
  } finally {
    src.width = src.height = 0;
  }
}
