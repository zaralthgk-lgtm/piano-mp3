const el = (id) => document.getElementById(id);
const canvas = el('gameCanvas');
const ctx = canvas.getContext('2d');

const DIFFICULTIES = {
  easy: { minGap: 0.32, dbl: 0, special: 0.12, speed: 320, needed: 1.25 },
  normal: { minGap: 0.18, dbl: 0, special: 0.28, speed: 380, needed: 1.05 },
  hard: { minGap: 0.11, dbl: 0.22, special: 0.42, speed: 440, needed: 0.92 }
};

const KEYS = ['d', 'f', 'j', 'k'];
const HIT_Y = 530;
const LEAD_IN = 1.5;

let currentDiff = 'normal';
let audioOffsetMs = Number(localStorage.getItem('pianoMp3Offset') || 0);
let sfxEnabled = localStorage.getItem('pianoMp3Sfx') !== 'off';
let tracks = [];
let audioCtx = null;
let currentAudioBuffer = null;
let currentTitle = '';
let sessionNotes = [];
let currentSource = null;
let songStartTime = 0;
let lastFrameTime = 0;
let rafId = null;
let isPlaying = false;
let isPaused = false;
let customBgImage = null;
let pressedLanes = [false, false, false, false];
let activePointers = new Map();
let score = 0;
let displayedScore = 0;
const MAX_HP = 200;
let hp = MAX_HP;
let combo = 0;
let maxCombo = 0;
let marvelousCount = 0;
let excellentCount = 0;
let goodCount = 0;
let longNotesCompleted = 0;
let judgeTimer = null;

const offsetLabel = el('offsetLabel');
if (offsetLabel) offsetLabel.textContent = `Synchro : ${audioOffsetMs} ms`;

function updateOffset(delta) {
  audioOffsetMs = Math.max(-300, Math.min(300, audioOffsetMs + delta));
  if (offsetLabel) offsetLabel.textContent = `Synchro : ${audioOffsetMs} ms`;
  try { localStorage.setItem('pianoMp3Offset', String(audioOffsetMs)); } catch (_) {}
}

if (el('offsetMinusBtn')) el('offsetMinusBtn').addEventListener('click', () => updateOffset(-15));
if (el('offsetPlusBtn')) el('offsetPlusBtn').addEventListener('click', () => updateOffset(15));

const sfxBtn = el('sfxToggleBtn');
if (sfxBtn) {
  sfxBtn.textContent = sfxEnabled ? '🔊 SONS : ON' : '🔇 SONS : OFF';
  sfxBtn.addEventListener('click', () => {
    sfxEnabled = !sfxEnabled;
    sfxBtn.textContent = sfxEnabled ? '🔊 SONS : ON' : '🔇 SONS : OFF';
    try { localStorage.setItem('pianoMp3Sfx', sfxEnabled ? 'on' : 'off'); } catch (_) {}
  });
}

function getRankInfo(acc) {
  if (acc >= 99) return { code: 'SS', label: '👑 SS' };
  if (acc >= 95) return { code: 'S', label: 'S' };
  if (acc >= 85) return { code: 'A', label: 'A' };
  if (acc >= 70) return { code: 'B', label: 'B' };
  if (acc >= 50) return { code: 'C', label: 'C' };
  return { code: 'D', label: 'D' };
}

function getSavedScores() {
  try { return JSON.parse(localStorage.getItem('pianoMp3Scores') || '{}'); }
  catch (_) { return {}; }
}

function saveBestScore(title, diff, acc) {
  const all = getSavedScores();
  const key = `${title}__${diff}`;
  const rounded = Number(acc.toFixed(1));
  if (!all[key] || rounded > all[key].acc) {
    all[key] = { acc: rounded, rank: getRankInfo(rounded).code };
    try { localStorage.setItem('pianoMp3Scores', JSON.stringify(all)); } catch (_) {}
  }
}

function renderTrackList() {
  const saved = getSavedScores();
  const list = el('trackList');
  list.innerHTML = '';

  tracks.forEach((file) => {
    const title = file.name.replace(/\.mp3$/i, '');
    const record = saved[`${title}__${currentDiff}`];
    const item = document.createElement('li');
    const badge = document.createElement('span');
    badge.className = 'track-badge';

    if (record) {
      const info = getRankInfo(record.acc);
      badge.classList.add(`rank-${info.code}`);
      badge.innerHTML = `${info.label}<small>${record.acc}%</small>`;
    } else {
      badge.innerHTML = `--<small>0%</small>`;
    }

    const nameSpan = document.createElement('span');
    nameSpan.className = 'track-name';
    nameSpan.textContent = title;
    item.appendChild(badge);
    item.appendChild(nameSpan);
    item.addEventListener('click', () => selectTrack(file));
    list.appendChild(item);
  });
}

document.querySelectorAll('.diff-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.diff-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    currentDiff = btn.dataset.diff;
    renderTrackList();
  });
});

function applyCustomBackground(dataUrl) {
  if (!dataUrl) {
    document.body.style.backgroundImage = '';
    customBgImage = null;
    if (el('clearBgBtn')) el('clearBgBtn').hidden = true;
    try { localStorage.removeItem('pianoMp3Bg'); } catch (_) {}
    return;
  }
  document.body.style.backgroundImage = `url("${dataUrl}")`;
  if (el('clearBgBtn')) el('clearBgBtn').hidden = false;
  const img = new Image();
  img.onload = () => { customBgImage = img; };
  img.src = dataUrl;
}

if (el('bgInput')) {
  el('bgInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      applyCustomBackground(reader.result);
      try { localStorage.setItem('pianoMp3Bg', reader.result); } catch (_) {}
    };
    reader.readAsDataURL(file);
  });
}

if (el('clearBgBtn')) {
  el('clearBgBtn').addEventListener('click', () => {
    el('bgInput').value = '';
    applyCustomBackground(null);
  });
}

try {
  const savedBg = localStorage.getItem('pianoMp3Bg');
  if (savedBg) applyCustomBackground(savedBg);
} catch (_) {}

function handleFiles(fileList) {
  tracks = Array.from(fileList)
    .filter((f) => f.type.startsWith('audio/') || f.name.toLowerCase().endsWith('.mp3'))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const s = tracks.length > 1 ? 's' : '';
  el('trackCount').textContent = `${tracks.length} MP3 chargé${s}`;
  renderTrackList();
}
async function filterBand(audioBuffer, type, freq, q = 1.0) {
  const offline = new OfflineAudioContext(1, audioBuffer.length, audioBuffer.sampleRate);
  const src = offline.createBufferSource();
  src.buffer = audioBuffer;
  const filter = offline.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  src.connect(filter);
  filter.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}

async function analyzeAudioBuffer(audioBuffer) {
  const cfg = DIFFICULTIES[currentDiff];
  const sampleRate = audioBuffer.sampleRate;
  const step = Math.floor(sampleRate * 0.025);
  const winDur = step / sampleRate;

  const [bassData, melodyData] = await Promise.all([
    filterBand(audioBuffer, 'lowpass', 170),
    filterBand(audioBuffer, 'bandpass', 1400, 0.7)
  ]);

  const getFlux = (channel) => {
    const flux = [];
    let prevRms = 0;
    for (let i = 0; i + step <= channel.length; i += step) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += channel[i + j] * channel[i + j];
      const rms = Math.sqrt(sum / step);
      flux.push(Math.max(0, rms - prevRms * 0.85));
      prevRms = rms;
    }
    return flux;
  };

  const bassFlux = getFlux(bassData);
  const melFlux = getFlux(melodyData);

  const localNorm = (arr, idx) => {
    const s = Math.max(0, idx - 16);
    const e = Math.min(arr.length, idx + 16);
    let maxVal = 0.0001;
    let sum = 0;
    for (let k = s; k < e; k++) {
      if (arr[k] > maxVal) maxVal = arr[k];
      sum += arr[k];
    }
    const mean = sum / (e - s);
    return mean > 0.0002 ? arr[idx] / Math.max(mean * 1.4, maxVal * 0.45) : 0;
  };

  const notes = [];
  let lastNoteTime = -1;
  let currentLane = 1;
  let direction = 1;

  for (let w = 2; w < melFlux.length - 1; w++) {
    const time = w * winDur;
    if (time - lastNoteTime < cfg.minGap) continue;

    const melScore = localNorm(melFlux, w);
    const bassScore = localNorm(bassFlux, w);
    const isMelPeak = melScore > 1.0 && melFlux[w] >= melFlux[w - 1] && melFlux[w] >= melFlux[w + 1];
    const isBassPeak = bassScore > 1.05 && bassFlux[w] >= bassFlux[w - 1] && bassFlux[w] >= bassFlux[w + 1];

    if ((isMelPeak && melScore >= cfg.needed) || (isBassPeak && bassScore >= cfg.needed)) {
      if (Math.random() < 0.72) {
        currentLane += direction;
        if (currentLane > 3) { currentLane = 2; direction = -1; }
        if (currentLane < 0) { currentLane = 1; direction = 1; }
      } else {
        currentLane = Math.floor(Math.random() * 4);
      }

      let duration = 0;
      let next = w + 1;
      while (next < melFlux.length && duration < 0.7) {
        if (localNorm(melFlux, next) > 0.9 || localNorm(bassFlux, next) > 1.0) break;
        const idxSample = next * step;
        if (idxSample < melodyData.length && Math.abs(melodyData[idxSample]) < 0.015) break;
        duration += winDur;
        next++;
      }
      if (duration < 0.24) duration = 0;

      let type = 'tap';
      let endLane = currentLane;

      if (duration > 0) {
        if (Math.random() < cfg.special) {
          type = 'slide';
          const stepDir = currentLane === 0 ? 1 : currentLane === 3 ? -1 : direction;
          endLane = currentLane + stepDir;
        } else {
          type = 'hold';
        }
      } else if (isBassPeak && isMelPeak && Math.random() < cfg.special) {
        type = 'flick';
      }

      const t = Number(time.toFixed(3));
      const d = Number(duration.toFixed(3));
      notes.push({ time: t, lane: currentLane, endLane, duration: d, type });

      if (cfg.dbl > 0 && type === 'tap' && isBassPeak && isMelPeak && Math.random() < cfg.dbl) {
        const secondLane = (currentLane + 2) % 4;
        notes.push({ time: t, lane: secondLane, endLane: secondLane, duration: 0, type: 'tap' });
      }

      lastNoteTime = time;
      if (duration > 0) w = next - 1;
    }
  }
  return notes;
}
function playHitSound(type) {
  if (!sfxEnabled || !audioCtx) return;
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain);
  gain.connect(audioCtx.destination);

  if (type === 'flick') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(1950, now + 0.085);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.start(now);
    osc.stop(now + 0.09);
  } else if (type === 'marvelous') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1050, now);
    osc.frequency.exponentialRampToValueAtTime(1550, now + 0.055);
    gain.gain.setValueAtTime(0.20, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.start(now);
    osc.stop(now + 0.06);
  } else if (type === 'good') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.06);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.start(now);
    osc.stop(now + 0.065);
  } else if (type === 'miss') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(180, now);
    osc.frequency.exponentialRampToValueAtTime(90, now + 0.11);
    gain.gain.setValueAtTime(0.10, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.start(now);
    osc.stop(now + 0.12);
  }
}

function showJudge(label, color) {
  const j = el('judgeEl');
  j.textContent = label;
  j.style.color = color;
  j.classList.remove('rh-pop');
  void j.offsetWidth;
  j.classList.add('rh-pop');
  clearTimeout(judgeTimer);
  judgeTimer = setTimeout(() => { j.textContent = ''; }, 500);
}

function updateHud() {
  const centerHud = el('centerHud');
  const comboEl = el('comboEl');
  if (combo > 0) {
    centerHud.hidden = false;
    comboEl.textContent = String(combo);
    comboEl.classList.remove('rh-pop');
    void comboEl.offsetWidth;
    comboEl.classList.add('rh-pop');
  } else {
    centerHud.hidden = true;
  }

  const judged = sessionNotes.filter((n) => n.hit || n.missed).length;
  const weighted = marvelousCount + excellentCount * 0.8 + goodCount * 0.5;
  const liveAcc = judged > 0 ? Math.min(100, (weighted / judged) * 100) : 100;
  const info = getRankInfo(liveAcc);

  const rankEl = el('liveRankEl');
  rankEl.textContent = `${info.label} ${liveAcc.toFixed(0)}%`;
  rankEl.className = `rh-rank-pill rank-${info.code}`;

 const hpBar = el('liveHpBar');
const hpVal = Math.max(0, Math.min(MAX_HP, Math.round(hp)));
const hpPercent = (hpVal / MAX_HP) * 100;
el('hpLabel').textContent = `HP ${hpVal}/${MAX_HP}`;
hpBar.style.width = `${hpPercent}%`;
hpBar.classList.toggle('rh-hp-danger', hpPercent <= 25);
}

function changeHp(amount) {
  if (!isPlaying) return;
  hp = Math.max(0, Math.min(MAX_HP, hp + amount));
  updateHud();
  if (amount >= 2 && hp < MAX_HP) {
    const lbl = el('hpLabel');
    lbl.classList.add('rh-hp-heal');
    setTimeout(() => lbl.classList.remove('rh-hp-heal'), 400);
  }
  if (hp <= 0) triggerGameOver();
}

async function pauseGame() {
  if (!isPlaying || isPaused) return;
  isPaused = true;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  pressedLanes = [false, false, false, false];
  activePointers.clear();
  if (audioCtx && audioCtx.state === 'running') {
    await audioCtx.suspend();
  }
  el('pauseOverlay').hidden = false;
}

async function resumeGame() {
  if (!isPlaying || !isPaused) return;
  el('pauseOverlay').hidden = true;
  if (audioCtx && audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }
  lastFrameTime = audioCtx.currentTime;
  isPaused = false;
  rafId = requestAnimationFrame(drawFrame);
}

function stopAudio() {
  isPlaying = false;
  isPaused = false;
  if (el('pauseOverlay')) el('pauseOverlay').hidden = true;
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = null;
  if (currentSource) {
    currentSource.onended = null;
    try { currentSource.stop(); } catch (_) {}
    currentSource.disconnect();
    currentSource = null;
  }
}

function goToMenu() {
  stopAudio();
  renderTrackList();
  el('gameScreen').hidden = true;
  el('resultScreen').hidden = true;
  el('menuScreen').hidden = false;
}

function triggerGameOver() {
  stopAudio();
  const total = Math.max(1, sessionNotes.length);
  const weighted = marvelousCount + excellentCount * 0.8 + goodCount * 0.5;
  const acc = Math.min(100, (weighted / total) * 100);

  el('resultTitle').textContent = `${currentTitle} — ÉCHEC (${currentDiff.toUpperCase()})`;
  el('rankBadge').textContent = '💀 GAME OVER';
  el('rankBadge').className = 'rank rank-FAIL';
  el('finalScore').textContent = String(Math.floor(score));
  el('finalMaxCombo').textContent = String(maxCombo);
  el('finalAccuracy').textContent = `${acc.toFixed(1)}%`;
  el('finalLongNotes').textContent = String(longNotesCompleted);

  el('gameScreen').hidden = true;
  el('resultScreen').hidden = false;
}

function showResults() {
  stopAudio();
  const total = Math.max(1, sessionNotes.length);
  const weighted = marvelousCount + excellentCount * 0.8 + goodCount * 0.5;
  const acc = Math.min(100, (weighted / total) * 100);
  const info = getRankInfo(acc);

  saveBestScore(currentTitle, currentDiff, acc);

  el('resultTitle').textContent = `${currentTitle} (${currentDiff.toUpperCase()})`;
  el('rankBadge').textContent = info.label;
  el('rankBadge').className = `rank rank-${info.code}`;
  el('finalScore').textContent = String(Math.floor(score));
  el('finalMaxCombo').textContent = String(maxCombo);
  el('finalAccuracy').textContent = `${acc.toFixed(1)}%`;
  el('finalLongNotes').textContent = String(longNotesCompleted);

  el('gameScreen').hidden = true;
  el('resultScreen').hidden = false;
}

function registerHit(target, songTime) {
  const diff = Math.abs(target.time - songTime);
  target.hit = true;
  combo++;
  if (combo > maxCombo) maxCombo = combo;
  if (target.duration > 0) target.holding = true;

  if (diff <= 0.045) {
    score += 400;
    marvelousCount++;
    showJudge('MARVELOUS!', '#e879f9');
    playHitSound(target.type === 'flick' ? 'flick' : 'marvelous');
    navigator.vibrate?.(15);
    changeHp(1.5);
  } else if (diff <= 0.095) {
    score += 250;
    excellentCount++;
    showJudge('EXCELLENT', '#00ffcc');
    playHitSound(target.type === 'flick' ? 'flick' : 'marvelous');
    changeHp(0.8);
  } else {
    score += 120;
    goodCount++;
    showJudge('GOOD', '#ffd166');
    playHitSound('good');
    changeHp(currentDiff === 'hard' ? -2 : 0);
  }

  if (combo > 0 && combo % 15 === 0 && hp < 100) {
    changeHp(6);
    showJudge(`💚 +6 HP (${combo} COMBO)`, '#4ade80');
  }
}

function pressLane(lane, fromKeyboard = false) {
  if (!isPlaying || isPaused || lane < 0 || lane > 3 || pressedLanes[lane]) return;
  pressedLanes[lane] = true;

  const songTime = audioCtx.currentTime - songStartTime;
  const target = sessionNotes.find((n) => {
    if (n.hit || n.missed || n.lane !== lane) return false;
    if (Math.abs(n.time - songTime) > 0.15) return false;
    return n.type !== 'flick' || fromKeyboard;
  });
  if (target) registerHit(target, songTime);
}

function triggerFlick(lane) {
  if (!isPlaying || isPaused || lane < 0 || lane > 3) return;
  const songTime = audioCtx.currentTime - songStartTime;
  const target = sessionNotes.find((n) => {
    return !n.hit && !n.missed && n.type === 'flick' && Math.abs(n.lane - lane) <= 1 && Math.abs(n.time - songTime) <= 0.17;
  });
  if (target) {
    target.flicked = true;
    registerHit(target, songTime);
  }
}

function releaseLane(lane) {
  if (lane < 0 || lane > 3) return;
  pressedLanes[lane] = false;
  if (!isPlaying) return;
  const songTime = audioCtx.currentTime - songStartTime;
  sessionNotes.forEach((note) => {
    if (note.holding && (note.lane === lane || note.endLane === lane)) {
      note.holding = false;
      if (songTime >= note.time + note.duration - 0.14 && !note.longDone) {
        note.longDone = true;
        longNotesCompleted++;
        changeHp(2.5);
      }
    }
  });
}

function getExpectedSlideLane(note, songTime) {
  if (note.type !== 'slide' || note.duration <= 0) return note.lane;
  const progress = Math.max(0, Math.min(1, (songTime - note.time) / note.duration));
  return Math.round(note.lane + (note.endLane - note.lane) * progress);
}
function drawFrame() {
  if (!isPlaying || isPaused) return;
  const now = audioCtx.currentTime;
  const dt = Math.max(0, Math.min(0.05, now - lastFrameTime));
  lastFrameTime = now;

  const songTime = now - songStartTime;
  const safeSec = Math.max(0, Math.floor(songTime));
  el('timer').textContent = `${Math.floor(safeSec / 60)}:${String(safeSec % 60).padStart(2, '0')}`;

  displayedScore += (score - displayedScore) * 0.25;
  if (Math.abs(score - displayedScore) < 1) displayedScore = score;
  el('scoreEl').textContent = String(Math.floor(displayedScore)).padStart(7, '0');

  const speed = DIFFICULTIES[currentDiff].speed;
  const laneW = canvas.width / 4;

  for (let idx = 0; idx < sessionNotes.length; idx++) {
    const note = sessionNotes[idx];
    if (!note.hit && !note.missed && songTime - note.time > 0.17) {
      note.missed = true;
      combo = 0;
      showJudge('MISS', '#ff4d6d');
      playHitSound('miss');
      const penalty = currentDiff === 'hard' ? -28 : currentDiff === 'normal' ? -22 : -18;
      changeHp(penalty);
      if (!isPlaying) return;
    }
    if (note.holding) {
      const expectedLane = getExpectedSlideLane(note, songTime);
      const isHeld = pressedLanes[expectedLane] || pressedLanes[note.lane] || pressedLanes[note.endLane];
      if (isHeld && songTime < note.time + note.duration) {
        score += dt * 150;
    if (hp < MAX_HP)changeHp(dt * 1.5);
      } else {
        note.holding = false;
        if (!note.longDone && songTime >= note.time + note.duration - 0.14) {
          note.longDone = true;
          longNotesCompleted++;
          changeHp(2.5);
        }
      }
    }
  }

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (customBgImage) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    const scale = Math.max(canvas.width / customBgImage.width, canvas.height / customBgImage.height);
    const w = customBgImage.width * scale;
    const h = customBgImage.height * scale;
    ctx.drawImage(customBgImage, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    ctx.restore();
  }

  for (let i = 0; i < 4; i++) {
    if (pressedLanes[i]) {
      ctx.fillStyle = 'rgba(0, 255, 204, 0.22)';
      ctx.fillRect(i * laneW, 0, laneW, canvas.height);
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.strokeRect(i * laneW, 0, laneW, canvas.height);
    ctx.fillStyle = pressedLanes[i] ? '#00ffcc' : '#d4d4dc';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(KEYS[i].toUpperCase(), i * laneW + laneW / 2, HIT_Y + 42);
  }

  ctx.strokeStyle = '#00ffcc';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, HIT_Y);
  ctx.lineTo(canvas.width, HIT_Y);
  ctx.stroke();

  sessionNotes.forEach((note) => {
    if (note.hit && !note.holding) return;
    const yHead = note.holding ? HIT_Y : HIT_Y - (note.time - songTime) * speed;
    const pad = 0;
    const w = laneW - pad * 2;
    const xStart = note.lane * laneW + pad;
    const xEnd = note.endLane * laneW + pad;

    if (note.duration > 0) {
      const yTail = HIT_Y - (note.time + note.duration - songTime) * speed;
      if (yHead > -30 && yTail < canvas.height + 30) {
        const curX = note.holding && note.type === 'slide'
          ? xStart + (xEnd - xStart) * Math.max(0, Math.min(1, (songTime - note.time) / note.duration))
          : xStart;

        ctx.beginPath();
        ctx.moveTo(curX, yHead);
        ctx.lineTo(curX + w, yHead);
        ctx.lineTo(xEnd + w, yTail);
        ctx.lineTo(xEnd, yTail);
        ctx.closePath();

        ctx.fillStyle = note.type === 'slide' ? 'rgba(192, 132, 252, 0.55)' : 'rgba(0, 255, 204, 0.45)';
        ctx.fill();
        ctx.strokeStyle = note.type === 'slide' ? '#c084fc' : '#00ffcc';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    if (!note.hit && yHead > -30 && yHead < canvas.height + 30) {
      const h = 90;
      ctx.fillStyle = note.missed ? '#444455'
        : note.type === 'flick' ? '#ff4d94'
        : note.type === 'slide' ? '#c084fc'
        : note.type === 'hold' ? '#00ffcc'
        : '#60a5fa';
      ctx.fillRect(xStart, yHead - h, w, h);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(xStart, yHead - h, w, h);

      if (note.type === 'flick') {
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('▲', xStart + w / 2, yHead - 6);
      }
    }
  });

  rafId = requestAnimationFrame(drawFrame);
}

async function startGame() {
  stopAudio();
  const baseNotes = await analyzeAudioBuffer(currentAudioBuffer);
  sessionNotes = baseNotes.map((n) => ({
    ...n, hit: false, missed: false, holding: false, longDone: false
  }));

  score = 0;
  displayedScore = 0;
  hp = MAX_HP;
  combo = 0;
  maxCombo = 0;
  marvelousCount = 0;
  excellentCount = 0;
  goodCount = 0;
  longNotesCompleted = 0;
  pressedLanes = [false, false, false, false];
  activePointers.clear();
  el('judgeEl').textContent = '';
  updateHud();

  el('nowPlaying').textContent = currentTitle;
  el('menuScreen').hidden = true;
  el('resultScreen').hidden = true;
  el('gameScreen').hidden = false;

  const source = audioCtx.createBufferSource();
  source.buffer = currentAudioBuffer;
  source.connect(audioCtx.destination);

  songStartTime = audioCtx.currentTime + LEAD_IN + (audioOffsetMs / 1000);
  lastFrameTime = audioCtx.currentTime;
  currentSource = source;
  isPlaying = true;
  source.onended = () => { if (isPlaying) showResults(); };
  source.start(songStartTime);
  rafId = requestAnimationFrame(drawFrame);
}

async function selectTrack(file) {
  el('trackCount').textContent = `Analyse de « ${file.name} »...`;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const buf = file.isCloud
      ? await (await fetch(file.url)).arrayBuffer()
      : await file.arrayBuffer();
    currentAudioBuffer = await audioCtx.decodeAudioData(buf);
    currentTitle = file.name.replace(/\.mp3$/i, '');
  } catch (err) {
    el('trackCount').textContent = 'Impossible de décoder ce fichier audio.';
    console.error(err);
    return;
  }
  startGame();
}

async function loadCloudTracks() {
  el('trackCount').textContent = 'Chargement de la playlist en ligne...';
  try {
    let basePath = './';
    let res = await fetch('./liste.json?t=' + Date.now());
    if (!res.ok) {
      basePath = './songs/';
      res = await fetch('./songs/liste.json?t=' + Date.now());
    }
    if (!res.ok) throw new Error('Fichier liste.json introuvable (404)');

    const names = await res.json();
    tracks = names.map((name) => ({
      name,
      url: `${basePath}${encodeURIComponent(name)}`,
      isCloud: true
    }));

    const s = tracks.length > 1 ? 's' : '';
    el('trackCount').textContent = `${tracks.length} chanson${s} en ligne`;
    renderTrackList();
  } catch (err) {
    el('trackCount').textContent = `Erreur playlist : ${err.message}`;
    console.error(err);
  }
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || e.key.toLowerCase() === 'p') {
    if (isPaused) resumeGame();
    else if (isPlaying) pauseGame();
    return;
  }
  const lane = KEYS.indexOf(e.key.toLowerCase());
  if (lane === -1) return;
  e.preventDefault();
  if (!e.repeat) pressLane(lane, true);
});

window.addEventListener('keyup', (e) => {
  const lane = KEYS.indexOf(e.key.toLowerCase());
  if (lane !== -1) { e.preventDefault(); releaseLane(lane); }
});

function laneFromClientX(clientX) {
  const rect = canvas.getBoundingClientRect();
  return Math.max(0, Math.min(3, Math.floor(((clientX - rect.left) / rect.width) * 4)));
}

canvas.addEventListener('pointerdown', (e) => {
  const lane = laneFromClientX(e.clientX);
  activePointers.set(e.pointerId, { lane, x: e.clientX, y: e.clientY, flicked: false });
  pressLane(lane, false);
});

canvas.addEventListener('pointermove', (e) => {
  const ptr = activePointers.get(e.pointerId);
  if (!ptr) return;

  const dist = Math.hypot(e.clientX - ptr.x, e.clientY - ptr.y);
  if (!ptr.flicked && dist > 26) {
    ptr.flicked = true;
    triggerFlick(ptr.lane);
  }

  const newLane = laneFromClientX(e.clientX);
  if (newLane !== ptr.lane) {
    releaseLane(ptr.lane);
    ptr.lane = newLane;
    pressedLanes[newLane] = true;
  }
});

function endPointer(e) {
  const ptr = activePointers.get(e.pointerId);
  if (ptr) {
    releaseLane(ptr.lane);
    activePointers.delete(e.pointerId);
  }
}

window.addEventListener('pointerup', endPointer);
window.addEventListener('pointercancel', endPointer);

el('folderInput').addEventListener('change', (e) => handleFiles(e.target.files));
el('fileInput').addEventListener('change', (e) => handleFiles(e.target.files));
if (el('cloudTracksBtn')) el('cloudTracksBtn').addEventListener('click', loadCloudTracks);
el('backToMenuBtn').addEventListener('click', goToMenu);
el('pauseBtn').addEventListener('click', pauseGame);
el('resumeBtn').addEventListener('click', resumeGame);
el('pauseReplayBtn').addEventListener('click', startGame);
el('pauseMenuBtn').addEventListener('click', goToMenu);
el('replayBtn').addEventListener('click', startGame);
el('resultMenuBtn').addEventListener('click', goToMenu);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const btn = el('installBtn');
  if (btn) btn.hidden = false;
});

if (el('installBtn')) {
  el('installBtn').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    el('installBtn').hidden = true;
  });
}
