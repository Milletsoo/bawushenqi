/**
 * 扒舞神器 — 节拍检测模块 v0.3
 *
 * 新增：
 *   - 自动检测第1拍（downbeat）：分析每个8拍位置的能量强弱，最高能的=第1拍
 *   - 手动校准第1拍：点击模式按钮后点任意拍点重设第1拍
 *   - 起止动作标记：标记舞蹈第一个动作从哪拍进、最后一个动作到哪拍结束
 */

const BeatDetector = (() => {
  // ---- 内部状态 ----
  let bpm = null;
  let beats = [];              // 拍点时间数组（秒）
  let onsetEnvelope = null;    // ★ 保存能量曲线供 downbeat 检测
  let downbeatOffset = 0;      // 0-7：第1拍在8拍周期中的偏移
  let eightGroups = [];
  let remainderBeats = 0;

  // 动作标记
  let moveStartBeatIdx = null; // 起始动作对应的拍点索引
  let moveEndBeatIdx = null;   // 结束动作对应的拍点索引

  // 交互模式
  let clickMode = null;        // 'calibrate' | 'markStart' | 'markEnd' | null
  let isDragging = false;

  // ---- DOM 引用 ----
  let $btnAnalyze, $beatResult, $beatTimeline, $beatTimelineInner, $beatPlayhead;
  let $btnCalibrate, $btnMarkStart, $btnMarkEnd, $btnClearMoves, $moveInfo;

  function init(elements) {
    $btnAnalyze         = elements.btnAnalyze;
    $beatResult         = elements.beatResult;
    $beatTimeline       = elements.beatTimeline;
    $beatTimelineInner  = elements.beatTimelineInner;
    $beatPlayhead       = elements.beatPlayhead;

    // 动作标记按钮
    $btnCalibrate = elements.btnCalibrate;
    $btnMarkStart = elements.btnMarkStart;
    $btnMarkEnd   = elements.btnMarkEnd;
    $btnClearMoves = elements.btnClearMoves;
    $moveInfo     = elements.moveInfo;

    if ($btnAnalyze) {
      $btnAnalyze.addEventListener('click', () => analyze());
    }

    // ---- 模式按钮 ----
    if ($btnCalibrate) {
      $btnCalibrate.addEventListener('click', () => toggleMode('calibrate'));
    }
    if ($btnMarkStart) {
      $btnMarkStart.addEventListener('click', () => toggleMode('markStart'));
    }
    if ($btnMarkEnd) {
      $btnMarkEnd.addEventListener('click', () => toggleMode('markEnd'));
    }
    if ($btnClearMoves) {
      $btnClearMoves.addEventListener('click', () => clearMoves());
    }

    // ---- 节拍时间轴交互 ----
    if ($beatTimelineInner) {
      $beatTimelineInner.addEventListener('click', (e) => {
        if (isDragging) return;

        // 检查是否点击了拍点标记
        const tick = e.target.closest('.beat-tick');
        if (tick && clickMode) {
          // 模式激活 → 执行模式动作
          const beatIdx = parseInt(tick.dataset.beatIdx);
          executeModeAction(beatIdx);
          return;
        }

        if (clickMode) {
          // 点击空白 → 取消模式
          exitMode();
          return;
        }

        // 普通模式 → 跳转
        seekFromEvent(e);
      });

      if ($beatPlayhead) {
        $beatPlayhead.addEventListener('mousedown', (e) => {
          e.preventDefault();
          isDragging = true;
          $beatPlayhead.style.transition = 'none';
          document.body.style.cursor = 'ew-resize';
        });
      }
    }

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      seekFromEvent(e);
    });

    document.addEventListener('mouseup', () => {
      if (!isDragging) return;
      isDragging = false;
      document.body.style.cursor = '';
      if ($beatPlayhead) {
        $beatPlayhead.style.transition = 'left 0.15s linear';
      }
    });
  }

  // ==================== 模式管理 ====================

  function toggleMode(mode) {
    if (clickMode === mode) {
      exitMode();
      return;
    }
    exitMode();
    clickMode = mode;

    // 高亮对应按钮
    [$btnCalibrate, $btnMarkStart, $btnMarkEnd].forEach(b => {
      if (b) b.classList.remove('active');
    });

    if (mode === 'calibrate' && $btnCalibrate) $btnCalibrate.classList.add('active');
    if (mode === 'markStart' && $btnMarkStart) $btnMarkStart.classList.add('active');
    if (mode === 'markEnd' && $btnMarkEnd)     $btnMarkEnd.classList.add('active');

    // 给拍点加可点击光标
    if ($beatTimelineInner) {
      $beatTimelineInner.classList.add('mode-active');
    }
  }

  function exitMode() {
    clickMode = null;
    [$btnCalibrate, $btnMarkStart, $btnMarkEnd].forEach(b => {
      if (b) b.classList.remove('active');
    });
    if ($beatTimelineInner) {
      $beatTimelineInner.classList.remove('mode-active');
    }
  }

  function executeModeAction(beatIdx) {
    if (clickMode === 'calibrate') {
      calibrateDownbeat(beatIdx);
    } else if (clickMode === 'markStart') {
      markStartMove(beatIdx);
    } else if (clickMode === 'markEnd') {
      markEndMove(beatIdx);
    }
    exitMode();
  }

  // ==================== 第1拍校准 ====================

  /** 自动检测：哪个8拍位置（0-7）能量最强 = 第1拍 */
  function detectDownbeat(beats, onsetEnv, sr) {
    if (beats.length < 8) return 0;

    const hopSize = 512;
    const frameTime = hopSize / sr;

    // 对8个可能的位置，分别累加能量
    const scores = new Float32Array(8);
    const counts = new Uint32Array(8);

    beats.forEach((t, i) => {
      const frameIdx = Math.floor(t / frameTime);
      const pos = i % 8;
      if (frameIdx >= 0 && frameIdx < onsetEnv.length) {
        scores[pos] += onsetEnv[frameIdx];
        counts[pos]++;
      }
    });

    // 找平均能量最高的位置
    let bestPos = 0;
    let bestAvg = -Infinity;
    for (let p = 0; p < 8; p++) {
      const avg = counts[p] > 0 ? scores[p] / counts[p] : 0;
      if (avg > bestAvg) {
        bestAvg = avg;
        bestPos = p;
      }
    }

    // 偏移量 = 把能量最高的位置对齐到位置0
    return bestPos;
  }

  /** 手动校准：用户指定 beatIdx 为第1拍 → 调整 offset */
  function calibrateDownbeat(beatIdx) {
    downbeatOffset = beatIdx % 8;
    recomputeGroups();
    renderAll();
  }

  // ==================== 动作标记 ====================

  function markStartMove(beatIdx) {
    moveStartBeatIdx = beatIdx;
    renderAll();
  }

  function markEndMove(beatIdx) {
    moveEndBeatIdx = beatIdx;
    renderAll();
  }

  function clearMoves() {
    moveStartBeatIdx = null;
    moveEndBeatIdx = null;
    renderAll();
  }

  // ==================== 分组重算 ====================

  function recomputeGroups() {
    if (beats.length === 0) return;

    eightGroups = [];
    // 按 downbeatOffset 重新切分
    // 先去掉开头的 offset 个拍点（它们属于不完整的八拍前置部分）
    const alignedStart = downbeatOffset;
    const alignedBeats = beats.slice(alignedStart);
    const groupCount = Math.floor(alignedBeats.length / 8);
    remainderBeats = beats.length - (groupCount * 8 + alignedStart);
    if (remainderBeats < 0) remainderBeats = 0;

    for (let g = 0; g < groupCount; g++) {
      const startIdx = g * 8;
      eightGroups.push({
        groupNum: g + 1,
        beats: alignedBeats.slice(startIdx, startIdx + 8),
        startTime: alignedBeats[startIdx],
        endTime: alignedBeats[startIdx + 7],
      });
    }
  }

  // ==================== 渲染 ====================

  function renderResult() {
    let text = '';
    if (eightGroups.length > 0) {
      text += `<span class="beat-eight-count">${eightGroups.length} 个八拍</span>`;
    }
    if (remainderBeats > 0) {
      text += `<span style="color:var(--text-muted);">+ ${remainderBeats} 拍</span>`;
    }
    text += `<span class="beat-bpm">BPM ${bpm}</span>`;
    $beatResult.innerHTML = text;
  }

  function renderMoveInfo() {
    if (!$moveInfo) return;

    if (moveStartBeatIdx !== null || moveEndBeatIdx !== null) {
      let s = '';
      if (moveStartBeatIdx !== null) {
        s += beatLabel(moveStartBeatIdx);
      } else {
        s += '?';
      }
      s += ' → ';
      if (moveEndBeatIdx !== null) {
        s += beatLabel(moveEndBeatIdx);
      } else {
        s += '?';
      }
      $moveInfo.textContent = '动作范围: ' + s;
      $moveInfo.style.color = '#4caf50';
    } else {
      $moveInfo.textContent = '';
    }
  }

  /** 把拍点索引转换成人类可读的"第X个八拍第Y拍" */
  function beatLabel(beatIdx) {
    if (beatIdx === null || beatIdx === undefined) return '?';
    const adjustedIdx = beatIdx - downbeatOffset;
    if (adjustedIdx < 0) {
      return `开头第${beatIdx + 1}拍`;
    }
    const groupNum = Math.floor(adjustedIdx / 8) + 1;
    const posIn8 = (adjustedIdx % 8) + 1;
    return `第${groupNum}个八拍第${posIn8}拍`;
  }

  function renderAll() {
    renderResult();
    renderMoveInfo();
    drawBeatTicks();
  }

  function drawBeatTicks() {
    const video = Player.getVideo();
    if (!video || !video.duration) return;

    const duration = video.duration;
    const inner = $beatTimelineInner;

    // 清除旧标记（保留 playhead 和 move-markers）
    inner.querySelectorAll('.beat-tick, .move-marker').forEach(el => el.remove());

    // 画拍点竖线
    beats.forEach((t, i) => {
      const leftPercent = (t / duration) * 100;
      // 基于 downbeatOffset 重新计算在八拍中的位置
      const adjustedIdx = i - downbeatOffset;
      let positionIn8;
      if (adjustedIdx >= 0) {
        positionIn8 = (adjustedIdx % 8) + 1;
      } else {
        // 开头的零散拍（在第一个完整八拍之前）
        positionIn8 = ((i % 8) + 1);
      }

      const tick = document.createElement('div');
      tick.className = `beat-tick beat-${positionIn8}`;
      tick.style.left = leftPercent + '%';
      tick.dataset.beatIdx = i;
      tick.title = beatLabel(i) + ` @ ${Player.formatTime(t)}`;
      inner.appendChild(tick);
    });

    // 画动作标记旗
    if (moveStartBeatIdx !== null && moveStartBeatIdx < beats.length) {
      const pct = (beats[moveStartBeatIdx] / duration) * 100;
      const flag = document.createElement('div');
      flag.className = 'move-marker move-marker-start';
      flag.style.left = pct + '%';
      flag.title = '起始动作: ' + beatLabel(moveStartBeatIdx);
      inner.appendChild(flag);
    }

    if (moveEndBeatIdx !== null && moveEndBeatIdx < beats.length) {
      const pct = (beats[moveEndBeatIdx] / duration) * 100;
      const flag = document.createElement('div');
      flag.className = 'move-marker move-marker-end';
      flag.style.left = pct + '%';
      flag.title = '结束动作: ' + beatLabel(moveEndBeatIdx);
      inner.appendChild(flag);
    }

    $beatTimelineInner.style.display = 'block';
    updatePlayhead();
  }

  /** 同步播放指针 */
  function updatePlayhead() {
    if (!$beatPlayhead || !$beatTimelineInner || $beatTimelineInner.style.display === 'none') return;
    if (isDragging) return;
    const video = Player.getVideo();
    if (!video || !video.duration) return;
    const percent = (video.currentTime / video.duration) * 100;
    $beatPlayhead.style.left = percent + '%';
  }

  // ==================== 视频切换 / 分析 ====================

  let currentVideoFile = null;
  function setVideoFile(file) {
    currentVideoFile = file;
    bpm = null;
    beats = [];
    onsetEnvelope = null;
    downbeatOffset = 0;
    eightGroups = [];
    remainderBeats = 0;
    moveStartBeatIdx = null;
    moveEndBeatIdx = null;
    exitMode();
    $beatResult.innerHTML = '';
    if ($moveInfo) $moveInfo.textContent = '';
    $beatTimelineInner.querySelectorAll('.beat-tick, .move-marker').forEach(el => el.remove());
    $beatTimelineInner.style.display = 'none';
    if ($btnAnalyze) $btnAnalyze.disabled = false;
  }

  async function analyze() {
    if (!currentVideoFile) {
      alert('请先上传视频文件');
      return;
    }

    $btnAnalyze.disabled = true;
    $btnAnalyze.textContent = '分析中…';
    $beatResult.innerHTML = '<span style="color:#f0a500;">⏳ 正在提取音频并分析节拍…</span>';

    try {
      const arrayBuffer = await readFileAsArrayBuffer(currentVideoFile);
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
      sampleRate = audioBuffer.sampleRate;
      audioCtx.close();

      const channelData = audioBuffer.getChannelData(0);
      onsetEnvelope = computeOnsetEnvelope(channelData, sampleRate);
      bpm = estimateBPM(onsetEnvelope, sampleRate);
      beats = findBeatsGrid(onsetEnvelope, bpm, sampleRate);

      // ★ 自动检测第1拍
      downbeatOffset = detectDownbeat(beats, onsetEnvelope, sampleRate);
      moveStartBeatIdx = null;
      moveEndBeatIdx = null;

      recomputeGroups();
      renderAll();
    } catch (err) {
      console.error('节拍分析失败:', err);
      $beatResult.innerHTML = '<span style="color:#e94560;">❌ 分析失败：' + err.message + '</span>';
    } finally {
      $btnAnalyze.disabled = false;
      $btnAnalyze.textContent = '🎵 分析节拍';
    }
  }

  // ==================== 交互工具 ====================

  function seekFromEvent(e) {
    const video = Player.getVideo();
    if (!video || !video.duration || !$beatTimelineInner) return;
    const rect = $beatTimelineInner.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percent = Math.max(0, Math.min(1, x / rect.width));
    video.currentTime = percent * video.duration;
    updatePlayhead();
  }

  // ==================== 算法 ====================

  function findBeatsGrid(onsetEnv, bpm, sr) {
    const hopSize = 512;
    const frameTime = hopSize / sr;
    const periodFrames = (60 / bpm) / frameTime;
    if (periodFrames < 2) return [];

    const maxPhase = Math.floor(periodFrames);
    let bestPhase = 0;
    let bestScore = -Infinity;

    for (let phase = 0; phase < maxPhase; phase++) {
      let score = 0;
      let count = 0;
      for (let pos = phase; pos < onsetEnv.length; pos += periodFrames) {
        const idx = Math.floor(pos);
        if (idx < onsetEnv.length) { score += onsetEnv[idx]; count++; }
      }
      const avgScore = count > 0 ? score / count : 0;
      if (avgScore > bestScore) { bestScore = avgScore; bestPhase = phase; }
    }

    const beatFrames = [];
    for (let pos = bestPhase; pos < onsetEnv.length; pos += periodFrames) {
      beatFrames.push(refineLocal(onsetEnv, pos, periodFrames));
    }

    const beatTimes = beatFrames.map(idx => idx * frameTime);
    const deduped = [beatTimes[0]];
    for (let i = 1; i < beatTimes.length; i++) {
      if (beatTimes[i] - deduped[deduped.length - 1] > 0.12) {
        deduped.push(beatTimes[i]);
      }
    }
    return deduped;
  }

  function refineLocal(onsetEnv, targetIdx, periodFrames) {
    const radius = Math.floor(periodFrames * 0.15);
    const start = Math.max(0, Math.floor(targetIdx - radius));
    const end = Math.min(onsetEnv.length - 1, Math.ceil(targetIdx + radius));
    let bestIdx = Math.floor(targetIdx);
    let bestVal = onsetEnv[bestIdx] || 0;
    for (let i = start; i <= end; i++) {
      if (onsetEnv[i] > bestVal) { bestVal = onsetEnv[i]; bestIdx = i; }
    }
    return bestIdx;
  }

  function computeOnsetEnvelope(channelData, sr) {
    const frameSize = 1024;
    const hopSize = 512;
    const numFrames = Math.floor((channelData.length - frameSize) / hopSize);
    const energies = new Float32Array(numFrames);
    for (let i = 0; i < numFrames; i++) {
      const offset = i * hopSize;
      let sum = 0;
      for (let j = 0; j < frameSize; j++) sum += channelData[offset + j] * channelData[offset + j];
      energies[i] = Math.sqrt(sum / frameSize);
    }
    const onsetEnv = new Float32Array(numFrames);
    for (let i = 1; i < numFrames; i++) {
      const diff = energies[i] - energies[i - 1];
      onsetEnv[i] = diff > 0 ? diff : 0;
    }
    return onsetEnv;
  }

  function estimateBPM(onsetEnv, sr) {
    const hopSize = 512;
    const frameTime = hopSize / sr;
    const minLag = Math.floor(0.3 / frameTime);
    const maxLag = Math.floor(1.0 / frameTime);
    const len = onsetEnv.length;
    const correlation = new Float32Array(maxLag - minLag + 1);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let sum = 0;
      for (let i = 0; i < len - lag; i++) sum += onsetEnv[i] * onsetEnv[i + lag];
      correlation[lag - minLag] = sum;
    }
    let bestIdx = 0, bestVal = -Infinity;
    for (let i = 0; i < correlation.length; i++) {
      if (correlation[i] > bestVal) { bestVal = correlation[i]; bestIdx = i; }
    }
    const bestLag = minLag + bestIdx;
    return Math.round(60 / (bestLag * frameTime));
  }

  function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsArrayBuffer(file);
    });
  }

  // ---- 公开 API ----
  return {
    init,
    setVideoFile,
    analyze,
    updatePlayhead,
    getBPM: () => bpm,
    getBeats: () => beats,
    getDownbeatOffset: () => downbeatOffset,
    getEightGroups: () => eightGroups,
    getRemainderBeats: () => remainderBeats,
    getMoveStartIdx: () => moveStartBeatIdx,
    getMoveEndIdx: () => moveEndBeatIdx,
    getAudioBuffer: () => audioBuffer,
    getSampleRate: () => sampleRate,
  };
})();
