/**
 * 扒舞神器 — 视频播放器模块
 *
 * 职责：视频加载、基础播放控制、变速播放、AB 循环
 */

const Player = (() => {
  // ---- 内部状态 ----
  let videoElement = null;
  let currentFile = null;
  let currentSpeed = 1.0;

  // AB 循环状态
  let loopStart = null;   // 秒
  let loopEnd = null;     // 秒
  let loopActive = false; // 是否处于循环中（AB 都设好了）

  // ---- DOM 引用（由 app.js 调用 init 时注入） ----
  let $playerSection, $videoWrapper, $videoInfo, $videoName, $videoDuration;
  let $speedBtns = [];
  let $btnSetA, $btnSetB, $btnClearAB, $timeA, $timeB, $abStatus;

  /** 初始化：绑定 DOM 元素和事件 */
  function init(elements) {
    $playerSection = elements.playerSection;
    $videoWrapper   = elements.videoWrapper;
    $videoInfo      = elements.videoInfo;
    $videoName      = elements.videoName;
    $videoDuration  = elements.videoDuration;

    // 初始化变速按钮
    if (elements.speedControls) {
      $speedBtns = Array.from(elements.speedControls.querySelectorAll('.speed-btn'));
      $speedBtns.forEach(btn => {
        btn.addEventListener('click', () => {
          const rate = parseFloat(btn.dataset.rate);
          setSpeed(rate);
        });
      });
    }

    // 初始化 AB 循环按钮
    $btnSetA    = document.getElementById('btnSetA');
    $btnSetB    = document.getElementById('btnSetB');
    $btnClearAB = document.getElementById('btnClearAB');
    $timeA      = document.getElementById('timeA');
    $timeB      = document.getElementById('timeB');
    $abStatus   = document.getElementById('abStatus');

    if ($btnSetA)    $btnSetA.addEventListener('click', setA);
    if ($btnSetB)    $btnSetB.addEventListener('click', setB);
    if ($btnClearAB) $btnClearAB.addEventListener('click', clearAB);
  }

  // ========== 变速 ==========

  /** 设置播放速度 */
  function setSpeed(rate) {
    currentSpeed = rate;
    if (videoElement) {
      videoElement.playbackRate = rate;
    }
    $speedBtns.forEach(btn => {
      const btnRate = parseFloat(btn.dataset.rate);
      btn.classList.toggle('active', btnRate === rate);
    });
  }

  /** 获取当前速度 */
  function getSpeed() {
    return currentSpeed;
  }

  // ========== AB 循环 ==========

  /** 设置 A 点（循环起点） */
  function setA() {
    if (!videoElement) return;
    loopStart = videoElement.currentTime;
    $timeA.textContent = formatTime(loopStart);
    $btnSetA.classList.add('set');
    updateABState();
  }

  /** 设置 B 点（循环终点） */
  function setB() {
    if (!videoElement) return;
    loopEnd = videoElement.currentTime;
    $timeB.textContent = formatTime(loopEnd);
    $btnSetB.classList.add('set');

    // 如果 B < A，自动交换
    if (loopStart !== null && loopEnd <= loopStart) {
      const tmp = loopStart;
      loopStart = loopEnd;
      loopEnd = tmp;
      $timeA.textContent = formatTime(loopStart);
      $timeB.textContent = formatTime(loopEnd);
    }

    updateABState();
  }

  /** 清除 AB 循环 */
  function clearAB() {
    loopStart = null;
    loopEnd = null;
    $timeA.textContent = '--:--';
    $timeB.textContent = '--:--';
    $btnSetA.classList.remove('set');
    $btnSetB.classList.remove('set');
    updateABState();
  }

  /** 更新 AB 循环的显示状态 */
  function updateABState() {
    const bothSet = loopStart !== null && loopEnd !== null;
    if (bothSet) {
      loopActive = true;
      $abStatus.textContent = '● 循环中';
      $abStatus.style.color = '#4caf50';
    } else {
      loopActive = false;
      if (loopStart !== null && loopEnd === null) {
        $abStatus.textContent = '已设A，等待B';
        $abStatus.style.color = '#f0a500';
      } else {
        $abStatus.textContent = '';
      }
    }
  }

  /** timeupdate 回调：AB 循环检测 + 节拍 playhead 同步 */
  function onTimeUpdate() {
    // 同步节拍时间轴播放指针
    if (typeof BeatDetector !== 'undefined') {
      BeatDetector.updatePlayhead();
    }

    // AB 循环检测
    if (!loopActive || !videoElement) return;
    if (loopEnd === null) return;

    if (videoElement.currentTime >= loopEnd) {
      videoElement.currentTime = loopStart;
    }
  }

  // ========== 格式化 ==========

  /** 格式化秒数为 mm:ss.ms（AB 循环显示用，精确到 0.1 秒） */
  function formatTime(seconds) {
    if (isNaN(seconds)) return '--:--';
    const m = Math.floor(seconds / 60);
    const s = (seconds % 60).toFixed(1);
    return `${m}:${String(s).padStart(4, '0')}`;
  }

  // ========== 视频加载 ==========

  /** 加载用户选择的视频文件 */
  function loadVideo(file) {
    // 移除旧 video（包括事件监听）
    if (videoElement) {
      videoElement.removeEventListener('timeupdate', onTimeUpdate);
      videoElement.remove();
      videoElement = null;
    }

    currentFile = file;
    // 重置 AB 循环
    clearAB();

    // 创建 video 元素
    videoElement = document.createElement('video');
    videoElement.src = URL.createObjectURL(file);
    videoElement.controls = true;
    videoElement.playsInline = true;
    videoElement.preload = 'metadata';
    videoElement.classList.add('player-video');

    // 加载完成后恢复当前速度设置
    videoElement.addEventListener('loadedmetadata', () => {
      $videoDuration.textContent = formatTime(videoElement.duration);
      videoElement.playbackRate = currentSpeed;
    });

    // 绑定 AB 循环的 timeupdate 检测
    videoElement.addEventListener('timeupdate', onTimeUpdate);

    $videoWrapper.appendChild(videoElement);

    $videoName.textContent = file.name;
    $playerSection.classList.add('visible');
    $videoInfo.style.display = 'flex';
  }

  /** 获取当前 video 元素（供其他模块使用） */
  function getVideo() {
    return videoElement;
  }

  /** 获取当前文件名 */
  function getFileName() {
    return currentFile ? currentFile.name : '';
  }

  // ---- 公开 API ----
  return {
    init,
    loadVideo,
    setSpeed,
    getSpeed,
    getVideo,
    getFileName,
    formatTime,
  };
})();
