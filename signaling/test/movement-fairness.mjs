import assert from 'node:assert/strict';

// Feed each control the same maximum-distance command. Tick the actual
// simulation without a rendering clock so event cadence cannot change the result.
export async function checkMovementFairness(page, platform) {
  const p = await page(platform, {hasTouch: true});
  await p.locator('#titleCampaignButton').click();
  const runs = await p.evaluate(() => {
    const rect = canvas.getBoundingClientRect();
    const pointer = (type, step, side, y) => canvas.dispatchEvent(new PointerEvent('pointer' + step, {
      pointerId: type === 'mouse' ? 17 : 41, pointerType: type, button: 0,
      buttons: step === 'up' ? 0 : 1, bubbles: true, cancelable: true,
      clientX: rect.left + rect.width * (side === 'left' ? .25 : .75),
      clientY: rect.top + rect.height * y
    }));
    const result = [];
    for (const role of ['solo', 'shared-left', 'shared-right', 'host', 'guest', 'online-host', 'online-guest']) {
      const side = role.endsWith('guest') || role === 'shared-right' ? 'right' : 'left';
      const own = side === 'right' ? right : left;
      const other = own === left ? right : left;
      mode = role === 'solo' ? 1 : 2;
      onlineSession = role.startsWith('online-') ? {close(){}} : null;
      lanConnected = role.endsWith('host') || role.endsWith('guest');
      lanRole = lanConnected ? role.replace('online-', '') : 'none';
      lanChannel = lanConnected ? {readyState: 'open', send() {}} : null;
      paused = waitingForServe = false;
      gameWindowFocused = true;
      const bounds = visiblePlayfieldBounds();
      const inputs = ['keys', 'mouse', 'keys+mouse', 'pad', 'keys+pad', 'drag', 'enabled+drag',
        'tap', 'tap+drag', 'tap+keys', 'drag+pad', 'mouse+drag', 'tap+mouse'];
      for (const dir of [-1, 1]) for (const input of inputs) {
        clearHeldInput();
        resetPaddles();
        const otherStart = other.y;
        const goal = dir === 1 ? bounds.bottom - PADDLE_H : bounds.top;
        const distance = Math.abs(goal - own.y);
        const expected = Math.ceil(distance / PADDLE_SPEED);
        const dest = dir === 1 ? 1 : 0;
        saveData.tapToMove = input.includes('tap') || input.includes('enabled');
        if (input.includes('keys')) keys.add(side === 'left' ? (dir === 1 ? 's' : 'w') :
          (dir === 1 ? 'ArrowDown' : 'ArrowUp'));
        if (input.includes('tap')) {
          pointer('touch', 'down', side, dest);
          pointer('touch', 'up', side, dest);
        }
        for (const component of input.split('+')) {
          if (component !== 'drag' && component !== 'mouse') continue;
          const type = component === 'drag' ? 'touch' : 'mouse';
          pointer(type, 'down', side, .5);
          pointer(type, 'move', side, dest);
        }
        const pads = [];
        if (input.includes('pad')) pads[role === 'shared-right' ? 1 : 0] = {axes:[0,dir], buttons:[]};
        let ticks = 0, peak = 0;
        while (Math.abs(own.y - goal) > 1e-6 && ticks <= expected) {
          const before = own.y;
          updatePlayerPaddles(pads);
          peak = Math.max(peak, Math.abs(own.y - before));
          ticks++;
        }
        result.push({role, input, dir, expected, ticks, peak, limit:PADDLE_SPEED, isolated:other.y === otherStart});
      }
    }
    onlineSession = null;
    return result;
  });
  await p.context().close();
  assert.equal(runs.length, 182);
  for (const run of runs) {
    const label = platform + ' ' + JSON.stringify(run);
    assert.equal(run.ticks, run.expected, label);
    assert.ok(run.peak <= run.limit + 1e-6, label);
    assert.ok(run.isolated, label);
  }
}
