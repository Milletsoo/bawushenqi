/**
 * 扒舞神器 — 主入口
 *
 * 职责：
 *   1. 绑定上传区域的点击/拖拽事件
 *   2. 校验文件类型
 *   3. 将视频交给 Player 模块加载
 *
 * 后续阶段会在此接入更多模块（节拍检测、截图、画廊等）。
 */

document.addEventListener('DOMContentLoaded', () => {
  // ---- DOM 引用 ----
  const $uploadArea = document.getElementById('uploadArea');
  const $fileInput  = document.getElementById('fileInput');

  const $playerSection = document.getElementById('playerSection');
  const $videoWrapper  = document.getElementById('videoWrapper');
  const $videoInfo     = document.getElementById('videoInfo');
  const $videoName     = document.getElementById('videoName');
  const $videoDuration = document.getElementById('videoDuration');
  const $speedControls = document.getElementById('speedControls');
  const $btnAnalyze         = document.getElementById('btnAnalyze');
  const $beatResult         = document.getElementById('beatResult');
  const $beatTimeline       = document.getElementById('beatTimeline');
  const $beatTimelineInner  = document.getElementById('beatTimelineInner');
  const $beatPlayhead       = document.getElementById('beatPlayhead');
  const $btnCalibrate       = document.getElementById('btnCalibrate');
  const $btnMarkStart       = document.getElementById('btnMarkStart');
  const $btnMarkEnd         = document.getElementById('btnMarkEnd');
  const $btnClearMoves      = document.getElementById('btnClearMoves');
  const $moveInfo           = document.getElementById('moveInfo');

  // ---- 初始化 Player 模块 ----
  Player.init({
    playerSection: $playerSection,
    videoWrapper:  $videoWrapper,
    videoInfo:     $videoInfo,
    videoName:     $videoName,
    videoDuration: $videoDuration,
    speedControls: $speedControls,
  });

  // ---- 初始化 BeatDetector 模块 ----
  BeatDetector.init({
    btnAnalyze:         $btnAnalyze,
    beatResult:         $beatResult,
    beatTimeline:       $beatTimeline,
    beatTimelineInner:  $beatTimelineInner,
    beatPlayhead:       $beatPlayhead,
    btnCalibrate:       $btnCalibrate,
    btnMarkStart:       $btnMarkStart,
    btnMarkEnd:         $btnMarkEnd,
    btnClearMoves:      $btnClearMoves,
    moveInfo:           $moveInfo,
  });

  // ---- 支持的文件类型 ----
  const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime', 'video/x-msvideo'];

  /** 校验并加载视频 */
  function handleFile(file) {
    if (!file) return;

    // 检查是否为视频文件
    if (!VIDEO_TYPES.includes(file.type) && !file.name.match(/\.(mp4|webm|ogg|mov|avi|mkv)$/i)) {
      alert('请选择视频文件（mp4 / webm / mov / avi / mkv）');
      return;
    }

    // 交给 Player 加载
    Player.loadVideo(file);

    // 告知节拍检测模块（重置上次分析结果）
    BeatDetector.setVideoFile(file);

    // 更新上传区域样式
    $uploadArea.classList.add('has-video');
    $uploadArea.querySelector('.upload-text').textContent = '点击更换视频';
    $uploadArea.querySelector('.upload-hint').textContent = file.name;
  }

  // ---- 事件绑定 ----

  // 点击上传区域 → 弹出文件选择框
  $uploadArea.addEventListener('click', () => {
    $fileInput.click();
  });

  // 文件选择
  $fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    handleFile(file);
  });

  // 拖拽上传
  $uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    $uploadArea.style.borderColor = 'var(--primary)';
    $uploadArea.style.background = 'var(--surface)';
  });

  $uploadArea.addEventListener('dragleave', () => {
    $uploadArea.style.borderColor = '';
    $uploadArea.style.background = '';
  });

  $uploadArea.addEventListener('drop', (e) => {
    e.preventDefault();
    $uploadArea.style.borderColor = '';
    $uploadArea.style.background = '';
    const file = e.dataTransfer.files[0];
    handleFile(file);
  });

  console.log('🕺 扒舞神器已就绪 — 选择一个视频文件开始吧！');
});
