function resolveRectCollision(h, quiet = false) {
  if (!rectsOverlapRaw(ball.x, ball.y, BALL_SIZE, BALL_SIZE, h.x, h.y, h.w, h.h)) return false;
  const level = currentLevel();
  // Use the previous position first, then retain the original overlap tie order.
  if (ball.prevX + BALL_SIZE <= h.x) {
    ball.x = h.x - BALL_SIZE;
    ball.vx = -Math.abs(ball.vx);
  } else if (ball.prevX >= h.x + h.w) {
    ball.x = h.x + h.w;
    ball.vx = Math.abs(ball.vx);
  } else if (ball.prevY + BALL_SIZE <= h.y) {
    ball.y = h.y - BALL_SIZE;
    ball.vy = -Math.abs(ball.vy);
  } else if (ball.prevY >= h.y + h.h) {
    ball.y = h.y + h.h;
    ball.vy = Math.abs(ball.vy);
  } else {
    const overlapLeft = ball.x + BALL_SIZE - h.x;
    const overlapRight = h.x + h.w - ball.x;
    const overlapTop = ball.y + BALL_SIZE - h.y;
    const overlapBottom = h.y + h.h - ball.y;
    const minOverlap = Math.min(overlapLeft, overlapRight, overlapTop, overlapBottom);
    if (minOverlap === overlapLeft) {
      ball.x = h.x - BALL_SIZE;
      ball.vx = -Math.abs(ball.vx);
    } else if (minOverlap === overlapRight) {
      ball.x = h.x + h.w;
      ball.vx = Math.abs(ball.vx);
    } else if (minOverlap === overlapTop) {
      ball.y = h.y - BALL_SIZE;
      ball.vy = -Math.abs(ball.vy);
    } else {
      ball.y = h.y + h.h;
      ball.vy = Math.abs(ball.vy);
    }
  }
  ball.vx += (h.vx || 0) * 0.32;
  ball.vy += (h.vy || 0) * 0.32;
  normalizeBallVelocity(level.ballSpeed * 0.9, level.maxSpeed + (h.bounce || 0));
  if (!quiet) {
    applyRectHazardImpact(h);
    chooseCpuError();
    playImpactSound(330, 0.03);
  }
  return true;
}

function resolveCircleCollision(h, quiet = false) {
  const cx = ball.x + BALL_HALF;
  const cy = ball.y + BALL_HALF;
  let dx = cx - h.x;
  let dy = cy - h.y;
  const minDist = h.r + BALL_HALF;
  if (Math.abs(dx) >= minDist || Math.abs(dy) >= minDist) return false;
  let dist = Math.hypot(dx, dy);
  if (dist >= minDist) return false;
  if (dist < 0.001) {
    dx = ball.vx || 1;
    dy = ball.vy || 0;
    dist = Math.hypot(dx, dy);
  }
  const nx = dx / dist;
  const ny = dy / dist;
  const dot = ball.vx * nx + ball.vy * ny;
  const level = currentLevel();
  ball.vx = ball.vx - 2 * dot * nx + (h.vx || 0) * 0.35;
  ball.vy = ball.vy - 2 * dot * ny + (h.vy || 0) * 0.35;
  ball.x = h.x + nx * minDist - BALL_HALF;
  ball.y = h.y + ny * minDist - BALL_HALF;
  const boost = h.boost || 0.35;
  normalizeBallVelocity(level.ballSpeed * 0.94, level.maxSpeed + boost);
  if (!quiet) {
    applyCircleHazardImpact(h);
    chooseCpuError();
    if (dot < 0) playImpactSound(520, 0.035);
  }
  return true;
}

function resolveHazardCollisions() {
  for (const h of hazards) {
    const hit = h.type === "circle" ? resolveCircleCollision(h) : resolveRectCollision(h);
    // A real contact owns its outgoing speed. CPU prediction calls the quiet
    // solvers directly, and a Split collision must not cancel the primary ramp.
    if (hit && ball !== royalSplitBall) rallyLaunchTargetSpeed = 0;
  }
}

function reflectYForBounds() {
  const bounds = visiblePlayfieldBounds();
  if (ball.y <= bounds.top) {
    const struck = ball.vy < 0;
    ball.y = bounds.top;
    ball.vy = Math.abs(ball.vy);
    if (struck) playImpactSound(300, 0.025);
  }
  if (ball.y + BALL_SIZE >= bounds.bottom) {
    const struck = ball.vy > 0;
    ball.y = bounds.bottom - BALL_SIZE;
    ball.vy = -Math.abs(ball.vy);
    if (struck) playImpactSound(300, 0.025);
  }
}
