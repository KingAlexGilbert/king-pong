// Keep the simulation at 60 Hz independently of the display refresh rate.
function resetFrameClock() {
  resetVisualHistory();
  previousFrameTime = null;
  accumulatedFrameMs = 0;
  lastCanvasDrawAt = -Infinity;
}

function loop(timestamp) {
  requestAnimationFrame(loop);
  if (document.hidden) {
    resetFrameClock();
    return;
  }
  if (!Number.isFinite(timestamp)) return;
  pollRoyalGalleryGamepad(timestamp);
  if (previousFrameTime === null) previousFrameTime = timestamp;
  const elapsed = Math.max(0, timestamp - previousFrameTime);
  previousFrameTime = timestamp;
  if (document.body.classList.contains("title-active") && !creditsActive && !bossIntroActive) {
    accumulatedFrameMs = 0;
    lastCanvasDrawAt = -Infinity;
    return;
  }
  accumulatedFrameMs = Math.min(accumulatedFrameMs + elapsed, FIXED_STEP_MS * MAX_CATCHUP_STEPS);
  let steps = 0;
  while (accumulatedFrameMs + 0.000001 >= FIXED_STEP_MS && steps < MAX_CATCHUP_STEPS) {
    if (isLanGuestActive()) {
      update();
    } else {
      visualPrevious = visualCurrent || captureVisualState();
      update();
      visualCurrent = captureVisualState();
    }
    accumulatedFrameMs = Math.max(0, accumulatedFrameMs - FIXED_STEP_MS);
    steps++;
  }
  const staticPause = paused && !hasResumeCountdown() && !creditsActive && !bossIntroActive;
  if (!staticPause || paused !== previousPaused || timestamp - lastCanvasDrawAt >= 100) {
    renderFrame(accumulatedFrameMs / FIXED_STEP_MS, timestamp);
    lastCanvasDrawAt = timestamp;
  }
  previousPaused = paused;
}
