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
      // 方案1：直接解码（桌面端 Chrome/Edge 支持从视频容器提取音频）
      try {
        audioBuffer = await decodeAudioDirect(currentVideoFile);
      } catch (err1) {
        console.warn('直接解码失败（可能是移动端浏览器），启用备用方案:', err1.message);
        $beatResult.innerHTML = '<span style="color:#f0a500;">⏳ 正在用备用方案提取音频（需播放一遍视频）…</span>';
        // 方案2：通过视频播放提取音频（兼容所有移动端浏览器）
        audioBuffer = await decodeAudioViaPlayback(currentVideoFile);
      }

      sampleRate = audioBuffer.sampleRate;
      const channelData = audioBuffer.getChannelData(0);
      onsetEnvelope = computeOnsetEnvelope(channelData, sampleRate);
      bpm = estimateBPM(onsetEnvelope, sampleRate);
      beats = findBeatsGrid(onsetEnvelope, bpm, sampleRate);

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

  // ==================== 音频提取（双方案） ====================

  /**
   * 方案1：直接解码（桌面端专长）
   * Chrome/Edge 能智能从视频容器中提取音频轨道
   */
  async function decodeAudioDirect(file) {
    const arrayBuffer = await readFileAsArrayBuffer(file);
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    // iOS Safari 的 AudioContext 可能处于 suspended 状态，需要手动唤醒
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    try {
      const buffer = await audioCtx.decodeAudioData(arrayBuffer);
      audioCtx.close();
      return buffer;
    } catch (e) {
      audioCtx.close();
      throw e;
    }
  }

  /**
   * 方案2：通过播放视频提取音频（移动端兼容）
   *
   * 原理：移动端浏览器不能直接从视频文件解码音频，
   * 但可以通过 <video> 播放时捕获音频输出。
   *
   * 关键：视频元素不能完全隐藏（手机会暂停隐藏视频的播放），
   * 改为放在可视区域内极小的位置。
   */
  async function decodeAudioViaPlayback(file) {
    // 创建极小的可见视频元素（不能 offscreen，手机端会暂停）
    const video = document.createElement('video');
    video.src = URL.createObjectURL(file);
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.preload = 'auto';
    video.style.cssText = `
      position: fixed; top: 0; left: 0;
      width: 2px; height: 2px;
      opacity: 0.01; z-index: -1;
      pointer-events: none;
    `;
    document.body.appendChild(video);

    try {
      // 等待视频元数据就绪
      await new Promise((resolve, reject) => {
        const onMeta = () => { cleanup(); resolve(); };
        const onErr = () => { cleanup(); reject(new Error('视频无法加载')); };
        const cleanup = () => {
          video.removeEventListener('loadedmetadata', onMeta);
          video.removeEventListener('error', onErr);
        };
        video.addEventListener('loadedmetadata', onMeta, { once: true });
        video.addEventListener('error', onErr, { once: true });
      });

      const duration = video.duration;
      if (!duration || duration <= 0) {
        throw new Error('无法获取视频时长');
      }

      // 创建音频上下文
      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume();
      }

      const source = audioCtx.createMediaElementSource(video);
      const capturedChunks = [];

      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (e) => {
        capturedChunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };

      source.connect(processor);
      processor.connect(audioCtx.destination);

      // 2 倍速（手机端 4x 可能不稳定）
      video.playbackRate = 2;

      // 开始播放
      await video.play();

      // 监控播放进度，防止手机端静默暂停
      let lastTime = 0;
      let stallCount = 0;
      const progressTimer = setInterval(() => {
        if (video.paused && !video.ended && video.currentTime < duration - 0.5) {
          stallCount++;
          console.warn('视频被暂停，尝试恢复 (第' + stallCount + '次)');
          video.play().catch(() => {});
        }
        // 检测是否卡在同一位置
        if (Math.abs(video.currentTime - lastTime) < 0.01 && !video.paused) {
          stallCount++;
          if (stallCount > 10) {
            console.warn('视频可能卡住，强制继续');
            video.currentTime = Math.min(video.currentTime + 2, duration - 1);
            stallCount = 0;
          }
        } else {
          stallCount = Math.max(0, stallCount - 1);
        }
        lastTime = video.currentTime;
      }, 1000);

      // 等待播放结束
      await new Promise((resolve) => {
        const onEnded = () => { video.removeEventListener('ended', onEnded); resolve(); };
        video.addEventListener('ended', onEnded);
        // 超时保护：实际时长/倍速 + 30秒
        const timeoutMs = Math.ceil((duration / video.playbackRate) * 1000) + 30000;
        setTimeout(() => {
          video.removeEventListener('ended', onEnded);
          resolve();
        }, timeoutMs);
      });

      clearInterval(progressTimer);

      // 合并采样
      const totalLen = capturedChunks.reduce((s, a) => s + a.length, 0);
      if (totalLen === 0) {
        throw new Error('未能捕获到音频数据（视频可能没有音轨）');
      }

      const combined = new Float32Array(totalLen);
      let offset = 0;
      for (const chunk of capturedChunks) {
        combined.set(chunk, offset);
        offset += chunk.length;
      }

      const audioBuffer = audioCtx.createBuffer(1, combined.length, audioCtx.sampleRate);
      audioBuffer.getChannelData(0).set(combined);

      source.disconnect();
      processor.disconnect();
      audioCtx.close();

      return audioBuffer;
    } finally {
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (video.parentNode) video.parentNode.removeChild(video);
    }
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
