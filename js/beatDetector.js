/**
 * 扒舞神器 — 节拍检测模块
 *
 * 职责：从视频中提取音频，计算 BPM 和均匀分布的拍点时间序列，
 *       以八拍为单位展示结果，并在视频下方渲染对齐的节拍时间轴。
 *       时间轴上的指针可拖动，同时控制视频和节拍两条轴线。
 *
 * 算法改进（v0.2）：
 *   之前的问题是每个拍点独立吸附局部峰值，误差累积 → 间距不均。
 *   现在改用"网格法"：先确定 BPM，然后尝试所有可能的相位偏移，
 *   选能量总分最高的那个，之后所有拍点固定间距均匀排列
 *   （仅在 ±15% 范围内微调，且不影响后续拍点位置）。
 */

const BeatDetector = (() => {
  // ---- 内部状态 ----
  let bpm = null;
  let beats = [];            // 拍点时间数组（秒）— 均匀分布
  let eightGroups = [];
  let remainderBeats = 0;
  let audioBuffer = null;
  let sampleRate = 44100;

  // ---- 拖拽状态 ----
  let isDragging = false;

  // ---- DOM 引用 ----
  let $btnAnalyze, $beatResult, $beatTimeline, $beatTimelineInner, $beatPlayhead;

  function init(elements) {
    $btnAnalyze         = elements.btnAnalyze;
    $beatResult         = elements.beatResult;
    $beatTimeline       = elements.beatTimeline;
    $beatTimelineInner  = elements.beatTimelineInner;
    $beatPlayhead       = elements.beatPlayhead;

    if ($btnAnalyze) {
      $btnAnalyze.addEventListener('click', () => analyze());
    }

    // ---- 节拍时间轴交互：点击跳转 + 拖拽指针 ----
    if ($beatTimelineInner) {
      // 点击时间轴任意位置 → 视频跳转
      $beatTimelineInner.addEventListener('click', (e) => {
        if (isDragging) return; // 拖拽中不触发点击
        seekFromEvent(e);
      });

      // 拖拽指针
      if ($beatPlayhead) {
        $beatPlayhead.addEventListener('mousedown', (e) => {
          e.preventDefault();
          isDragging = true;
          $beatPlayhead.style.transition = 'none'; // 拖拽时关掉平滑动画
          document.body.style.cursor = 'ew-resize';
        });
      }
    }

    // 全局 mousemove / mouseup（拖拽时即使在元素外也能响应）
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

  /** 根据鼠标事件计算时间位置并 seek 视频 */
  function seekFromEvent(e) {
    const video = Player.getVideo();
    if (!video || !video.duration || !$beatTimelineInner) return;

    const rect = $beatTimelineInner.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percent = Math.max(0, Math.min(1, x / rect.width));
    const targetTime = percent * video.duration;

    video.currentTime = targetTime;
    updatePlayhead();
  }

  // ==================== 视频切换 ====================

  let currentVideoFile = null;
  function setVideoFile(file) {
    currentVideoFile = file;
    bpm = null;
    beats = [];
    eightGroups = [];
    remainderBeats = 0;
    audioBuffer = null;
    $beatResult.innerHTML = '';
    $beatTimelineInner.querySelectorAll('.beat-tick').forEach(el => el.remove());
    $beatTimelineInner.style.display = 'none';
    if ($btnAnalyze) $btnAnalyze.disabled = false;
  }

  // ==================== 主流程：分析 ====================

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
      const onsetEnv = computeOnsetEnvelope(channelData, sampleRate);
      bpm = estimateBPM(onsetEnv, sampleRate);

      // ★ 网格法：均匀节拍
      beats = findBeatsGrid(onsetEnv, bpm, sampleRate);

      computeEightGroups();
      renderResult();
      drawBeatTicks();
    } catch (err) {
      console.error('节拍分析失败:', err);
      $beatResult.innerHTML = '<span style="color:#e94560;">❌ 分析失败：' + err.message + '</span>';
    } finally {
      $btnAnalyze.disabled = false;
      $btnAnalyze.textContent = '🎵 分析节拍';
    }
  }

  // ==================== 八拍分组 ====================

  function computeEightGroups() {
    eightGroups = [];
    const groupCount = Math.floor(beats.length / 8);
    remainderBeats = beats.length % 8;

    for (let g = 0; g < groupCount; g++) {
      const startIdx = g * 8;
      eightGroups.push({
        groupNum: g + 1,
        startBeat: g + 1,
        beats: beats.slice(startIdx, startIdx + 8),
        startTime: beats[startIdx],
        endTime: beats[startIdx + 7],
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
      text += `<span style="color:#f0a500;">+ ${remainderBeats} 拍</span>`;
    }
    text += `<span class="beat-bpm">BPM ${bpm}</span>`;
    text += `<span style="color:var(--text-muted);font-size:12px;">共 ${beats.length} 拍</span>`;
    $beatResult.innerHTML = text;
  }

  function drawBeatTicks() {
    const video = Player.getVideo();
    if (!video || !video.duration) return;

    const duration = video.duration;
    const inner = $beatTimelineInner;

    inner.querySelectorAll('.beat-tick').forEach(el => el.remove());

    beats.forEach((t, i) => {
      const leftPercent = (t / duration) * 100;
      const positionIn8 = (i % 8) + 1;

      const tick = document.createElement('div');
      tick.className = `beat-tick beat-${positionIn8}`;
      tick.style.left = leftPercent + '%';
      tick.title = `第${Math.floor(i / 8) + 1}个八拍 · ${positionIn8} @ ${Player.formatTime(t)}`;
      inner.appendChild(tick);
    });

    $beatTimelineInner.style.display = 'block';
    updatePlayhead();
  }

  /** 同步播放指针 */
  function updatePlayhead() {
    if (!$beatPlayhead || !$beatTimelineInner || $beatTimelineInner.style.display === 'none') return;
    if (isDragging) return; // 拖拽中不覆盖位置
    const video = Player.getVideo();
    if (!video || !video.duration) return;
    const percent = (video.currentTime / video.duration) * 100;
    $beatPlayhead.style.left = percent + '%';
  }

  // ==================== 核心算法：网格法找拍 ====================

  /**
   * ★ 网格法节拍追踪
   *
   * 原理：
   *   1. 算出每拍的帧间隔（从 BPM 反推）
   *   2. 在一个拍子周期内，逐个尝试"起始偏移"（0, 1, 2, ... periodFrames）
   *   3. 每个偏移：把网格铺满整个音频，累加所有网格点上的能量
   *   4. 选能量总和最高的偏移作为"最佳相位"
   *   5. 从最佳相位开始，按固定间隔输出拍点
   *   6. 每个拍点在 ±15% 范围内微调到局部峰值（但不影响后续拍点）
   *
   * 这样保证了：所有拍点间距 = 一个拍子周期（均匀的），
   * 同时每个拍点又能稍微贴近实际的鼓点位置。
   */
  function findBeatsGrid(onsetEnv, bpm, sr) {
    const hopSize = 512;
    const frameTime = hopSize / sr;
    const periodFrames = (60 / bpm) / frameTime; // 每拍对应多少帧

    if (periodFrames < 2) return []; // 安全保护

    // 步骤1：遍历所有可能的相位偏移，找到最佳的那个
    const maxPhase = Math.floor(periodFrames);
    let bestPhase = 0;
    let bestScore = -Infinity;

    for (let phase = 0; phase < maxPhase; phase++) {
      let score = 0;
      let count = 0;
      for (let pos = phase; pos < onsetEnv.length; pos += periodFrames) {
        const idx = Math.floor(pos);
        if (idx < onsetEnv.length) {
          score += onsetEnv[idx];
          count++;
        }
      }
      // 用平均分（避免拍数不同影响比较）
      const avgScore = count > 0 ? score / count : 0;
      if (avgScore > bestScore) {
        bestScore = avgScore;
        bestPhase = phase;
      }
    }

    // 步骤2：从最佳相位开始，按固定间隔生成拍点
    const beatFrames = [];
    for (let pos = bestPhase; pos < onsetEnv.length; pos += periodFrames) {
      // 微小局部精调（±15% 范围内找局部最高能量点）
      const refined = refineLocal(onsetEnv, pos, periodFrames);
      beatFrames.push(refined);
    }

    // 步骤3：帧索引 → 秒
    const beatTimes = beatFrames.map(idx => idx * frameTime);

    // 步骤4：去极端近的重复
    const deduped = [beatTimes[0]];
    for (let i = 1; i < beatTimes.length; i++) {
      if (beatTimes[i] - deduped[deduped.length - 1] > 0.12) {
        deduped.push(beatTimes[i]);
      }
    }

    return deduped;
  }

  /**
   * 在目标位置 ±15% 范围内找局部能量峰值
   * 注意：返回的索引不会用于计算下一个拍点——所以微调不会累积误差
   */
  function refineLocal(onsetEnv, targetIdx, periodFrames) {
    const radius = Math.floor(periodFrames * 0.15);
    const start = Math.max(0, Math.floor(targetIdx - radius));
    const end = Math.min(onsetEnv.length - 1, Math.ceil(targetIdx + radius));

    let bestIdx = Math.floor(targetIdx);
    let bestVal = onsetEnv[bestIdx] || 0;

    for (let i = start; i <= end; i++) {
      if (onsetEnv[i] > bestVal) {
        bestVal = onsetEnv[i];
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  // ==================== 基础工具函数 ====================

  function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsArrayBuffer(file);
    });
  }

  function computeOnsetEnvelope(channelData, sr) {
    const frameSize = 1024;
    const hopSize = 512;
    const numFrames = Math.floor((channelData.length - frameSize) / hopSize);
    const energies = new Float32Array(numFrames);

    for (let i = 0; i < numFrames; i++) {
      const offset = i * hopSize;
      let sum = 0;
      for (let j = 0; j < frameSize; j++) {
        sum += channelData[offset + j] * channelData[offset + j];
      }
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
      for (let i = 0; i < len - lag; i++) {
        sum += onsetEnv[i] * onsetEnv[i + lag];
      }
      correlation[lag - minLag] = sum;
    }

    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < correlation.length; i++) {
      if (correlation[i] > bestVal) { bestVal = correlation[i]; bestIdx = i; }
    }

    const bestLag = minLag + bestIdx;
    const beatPeriodSec = bestLag * frameTime;
    return Math.round(60 / beatPeriodSec);
  }

  // ---- 公开 API ----
  return {
    init,
    setVideoFile,
    analyze,
    updatePlayhead,
    getBPM: () => bpm,
    getBeats: () => beats,
    getEightGroups: () => eightGroups,
    getRemainderBeats: () => remainderBeats,
    getAudioBuffer: () => audioBuffer,
    getSampleRate: () => sampleRate,
  };
})();
