/**
 * 扒舞神器 — 节拍检测模块
 *
 * 职责：从视频中提取音频，计算 BPM 和拍点时间序列，
 *       以八拍为单位展示结果，并在视频下方渲染对齐的节拍时间轴。
 *
 * 算法说明：
 *   1. 用浏览器内置的音频解码器从视频文件中提取音频波形
 *   2. 计算"能量变化曲线"（onset detection function）
 *   3. 自相关 → BPM，然后在能量曲线上追踪每个拍点
 *   4. 按每 8 拍分组，以舞蹈计数方式展示
 */

const BeatDetector = (() => {
  // ---- 内部状态 ----
  let bpm = null;
  let beats = [];            // 拍点时间数组（秒）
  let eightGroups = [];      // 八拍分组 [{groupNum, startBeat, beats[]}]
  let remainderBeats = 0;   // 不足八拍的余数
  let audioBuffer = null;
  let sampleRate = 44100;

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
  }

  /** 切换视频后重置 */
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
      beats = findBeats(onsetEnv, bpm, sampleRate);

      // 八拍分组
      computeEightGroups();

      // 渲染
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
        groupNum: g + 1,            // 第几个八拍（1-based）
        startBeat: g + 1,           // 舞蹈计数前缀（如"3"表示"3-2-3-4-5-6-7-8"）
        beats: beats.slice(startIdx, startIdx + 8),
        startTime: beats[startIdx],
        endTime: beats[startIdx + 7],
      });
    }
  }

  // ==================== 渲染 ====================

  /** 显示分析结果（八拍计数 + BPM） */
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

  /** 画节拍时间轴上的拍点标记 */
  function drawBeatTicks() {
    const video = Player.getVideo();
    if (!video || !video.duration) return;

    const duration = video.duration;
    const inner = $beatTimelineInner;

    // 清除旧标记（保留 playhead）
    inner.querySelectorAll('.beat-tick').forEach(el => el.remove());

    // 为每个拍点画竖线
    beats.forEach((t, i) => {
      const leftPercent = (t / duration) * 100;
      const positionIn8 = (i % 8) + 1; // 1-8

      const tick = document.createElement('div');
      tick.className = `beat-tick beat-${positionIn8}`;
      tick.style.left = leftPercent + '%';
      tick.title = `第${Math.floor(i / 8) + 1}个八拍 · ${positionIn8} @ ${Player.formatTime(t)}`;
      inner.appendChild(tick);
    });

    // 显示时间轴
    $beatTimelineInner.style.display = 'block';

    // 初始定位 playhead
    updatePlayhead();
  }

  /**
   * 更新播放指针位置（由 Player 的 timeupdate 事件触发）
   * 使白色竖线跟随视频播放进度移动
   */
  function updatePlayhead() {
    if (!$beatPlayhead || !$beatTimelineInner || $beatTimelineInner.style.display === 'none') return;

    const video = Player.getVideo();
    if (!video || !video.duration) return;

    const percent = (video.currentTime / video.duration) * 100;
    $beatPlayhead.style.left = percent + '%';
  }

  // ==================== 音频分析算法 ====================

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
      if (correlation[i] > bestVal) {
        bestVal = correlation[i];
        bestIdx = i;
      }
    }

    const bestLag = minLag + bestIdx;
    const beatPeriodSec = bestLag * frameTime;
    return Math.round(60 / beatPeriodSec);
  }

  function findBeats(onsetEnv, bpm, sr) {
    const hopSize = 512;
    const frameTime = hopSize / sr;
    const beatPeriodFrames = (60 / bpm) / frameTime;

    let seedIdx = 0;
    let seedVal = -Infinity;
    for (let i = 0; i < onsetEnv.length; i++) {
      if (onsetEnv[i] > seedVal) { seedVal = onsetEnv[i]; seedIdx = i; }
    }

    const beatIdxs = [];
    let currentIdx = seedIdx;
    while (currentIdx < onsetEnv.length) {
      beatIdxs.push(currentIdx);
      currentIdx = refineBeat(onsetEnv, currentIdx + beatPeriodFrames, beatPeriodFrames);
    }
    currentIdx = seedIdx - beatPeriodFrames;
    while (currentIdx > 0) {
      beatIdxs.push(currentIdx);
      currentIdx = refineBeat(onsetEnv, currentIdx - beatPeriodFrames, beatPeriodFrames);
    }

    beatIdxs.sort((a, b) => a - b);
    const beatTimes = beatIdxs.map(idx => idx * frameTime);
    const deduped = [beatTimes[0]];
    for (let i = 1; i < beatTimes.length; i++) {
      if (beatTimes[i] - deduped[deduped.length - 1] > 0.15) {
        deduped.push(beatTimes[i]);
      }
    }
    return deduped;
  }

  function refineBeat(onsetEnv, targetIdx, beatPeriodFrames) {
    const searchRadius = Math.floor(beatPeriodFrames * 0.25);
    const start = Math.max(0, Math.floor(targetIdx - searchRadius));
    const end = Math.min(onsetEnv.length - 1, Math.ceil(targetIdx + searchRadius));
    let bestIdx = start;
    let bestVal = -Infinity;
    for (let i = start; i <= end; i++) {
      if (onsetEnv[i] > bestVal) { bestVal = onsetEnv[i]; bestIdx = i; }
    }
    return bestIdx !== Math.floor(targetIdx) ? bestIdx : Math.floor(targetIdx + beatPeriodFrames * 0.9);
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
