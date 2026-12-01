// 카메라: 화면 안 미리보기 + 촬영. 촬영 결과는 메모리의 Blob으로만 돌려줌.
// 초점: 연속 자동초점 + 셔터 시 한 번 더 초점 요청 + 선명하고 흔들리지 않을 때 찍기

import { CAMERA_OPTIONS as C } from '../rules/ocr.js';

let stream = null;
let imageCapture = null;
let video = null;
let track = null;
let caps = {};

export async function startCamera(videoEl) {
  video = videoEl;
  if (stream) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('이 브라우저는 카메라를 지원하지 않습니다.');
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 3840 },
      height: { ideal: 2160 },
    },
  });
  video.srcObject = stream;
  await video.play().catch(() => {});
  track = stream.getVideoTracks()[0];
  try { caps = track.getCapabilities?.() || {}; } catch { caps = {}; }
  await setFocus('continuous');
  imageCapture = ('ImageCapture' in window) ? new window.ImageCapture(track) : null;
  startMeter();
}

export function stopCamera() {
  stopMeter();
  torchOn = false;
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  track = null;
  imageCapture = null;
  if (video) video.srcObject = null;
}

export const cameraOn = () => !!stream;

// ---------- 조명(손전등) ----------
let torchOn = false;
export const torchSupported = () => !!caps.torch;
export async function setTorch(on) {
  if (!track || !caps.torch) return false;
  try {
    await track.applyConstraints({ advanced: [{ torch: !!on }] });
    torchOn = !!on;
    return true;
  } catch { return false; }
}
export const isTorchOn = () => torchOn;

// ---------- 초점 ----------
async function setFocus(mode) {
  if (!track || !caps.focusMode?.includes(mode)) return false;
  try {
    const adv = { focusMode: mode };
    if (mode !== 'continuous' && caps.pointsOfInterest !== undefined) adv.pointsOfInterest = [{ x: 0.5, y: 0.5 }];
    await track.applyConstraints({ advanced: [adv] });
    return true;
  } catch { return false; }
}

// 셔터 직전: 화면 가운데에 초점 한 번 더 맞추기 → 잠시 후 연속 초점으로 복귀
async function refocus() {
  if (await setFocus('single-shot')) {
    await sleep(C.refocusWaitMs);
    setTimeout(() => { setFocus('continuous'); }, 800);
  }
}

// ---------- 선명도·흔들림 측정 (미리보기를 작게 떠서 계산) ----------
const meter = { timer: null, canvas: null, prev: null, sharp: 0, motion: 1, history: [] };

function measure() {
  if (!video || !video.videoWidth) return;
  const W = 240, H = Math.round((W * video.videoHeight) / video.videoWidth) || 240;
  if (!meter.canvas) meter.canvas = document.createElement('canvas');
  const c = meter.canvas;
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; meter.prev = null; }
  const ctx = c.getContext('2d', { willReadFrequently: true });
  // 가운데 영역(문서가 있을 곳)만
  const sw = video.videoWidth * 0.8, sh = video.videoHeight * 0.8;
  ctx.drawImage(video, video.videoWidth * 0.1, video.videoHeight * 0.1, sw, sh, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H).data;
  const g = new Float32Array(W * H);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  // 라플라시안 분산 = 선명도
  let sum = 0, sum2 = 0, n = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const k = y * W + x;
    const v = 4 * g[k] - g[k - 1] - g[k + 1] - g[k - W] - g[k + W];
    sum += v; sum2 += v * v; n++;
  }
  const mean = sum / n;
  meter.sharp = sum2 / n - mean * mean;
  // 이전 화면과의 차이 = 흔들림
  if (meter.prev) {
    let diff = 0;
    for (let j = 0; j < g.length; j += 3) diff += Math.abs(g[j] - meter.prev[j]);
    meter.motion = diff / (g.length / 3);
  }
  meter.prev = g;
  const now = performance.now();
  meter.history.push({ t: now, s: meter.sharp });
  while (meter.history.length && now - meter.history[0].t > C.sharpWindowMs) meter.history.shift();
  onMeter?.(state());
}

function startMeter() {
  stopMeter();
  meter.timer = setInterval(measure, C.meterIntervalMs);
}
function stopMeter() {
  if (meter.timer) clearInterval(meter.timer);
  meter.timer = null; meter.prev = null; meter.history = [];
}

// 현재 상태: 최근 몇 초 중 가장 선명했던 값 대비 얼마나 선명한지 + 흔들림
function state() {
  const best = Math.max(C.sharpMin, ...meter.history.map((h) => h.s));
  const ratio = meter.sharp / best;
  const sharp = meter.sharp >= C.sharpMin && ratio >= C.sharpRatio;
  const steady = meter.motion <= C.motionMax;
  return { sharp, steady, ok: sharp && steady, score: Math.min(1, ratio) };
}

let onMeter = null;
export function setMeterListener(fn) { onMeter = fn; }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 선명하고 흔들림 없는 순간까지 기다림(최대 waitMs). 결과: true=좋은 순간, false=시간 초과
async function waitGoodMoment() {
  const t0 = performance.now();
  let okCount = 0;
  while (performance.now() - t0 < C.sharpWaitMs) {
    await sleep(C.meterIntervalMs);
    if (!meter.timer) measure();
    okCount = state().ok ? okCount + 1 : 0;
    if (okCount >= 2) return true;      // 두 번 연속 좋으면 촬영
  }
  return false;
}

// ---------- 촬영 ----------
function grabFrame() {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) throw new Error('카메라 화면이 아직 준비되지 않았습니다.');
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(video, 0, 0, w, h);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('촬영 실패'))), 'image/jpeg', 0.95));
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

let photoOpts = null;
async function photoSettings() {
  if (photoOpts) return photoOpts;
  photoOpts = {};
  try {
    const pc = await withTimeout(imageCapture.getPhotoCapabilities(), 1500);
    if (pc.fillLightMode?.includes('off')) photoOpts.fillLightMode = 'off';
    if (pc.imageWidth?.max) photoOpts.imageWidth = pc.imageWidth.max;
  } catch { /* 기본값 사용 */ }
  return photoOpts;
}

async function takeRaw() {
  if (Math.max(video.videoWidth, video.videoHeight) >= 3000 || !imageCapture) return grabFrame();
  try {
    const b = await withTimeout(imageCapture.takePhoto(await photoSettings()), 4000);
    if (torchOn) setTorch(true);   // 촬영 후 조명이 꺼지는 폰 대비
    if (b && b.size > 0) return b;
  } catch {
    imageCapture = null; // 이후로는 프레임 방식
  }
  return grabFrame();
}

// 결과: { blob, blurry }  blurry=true 면 선명한 순간을 못 잡고 찍음
export async function capture() {
  if (!stream) throw new Error('카메라가 꺼져 있습니다.');
  await refocus();
  const good = await waitGoodMoment();
  const blob = await takeRaw();
  return { blob, blurry: !good };
}
