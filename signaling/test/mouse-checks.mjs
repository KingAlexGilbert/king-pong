import assert from 'node:assert/strict';

// Real mouse input exercises pointer capture. Keep physics deterministic by
// ticking explicitly, including gestures completed between simulation frames.
export async function checkMouseControls(page, platform) {
  const p = await page(platform);
  p.setDefaultTimeout(5000);
  const click = id => p.locator('#' + id).click();
  const selected = id => p.locator('#' + id).getAttribute('aria-pressed');
  const tick = () => p.evaluate(() => { updatePlayerPaddles([]); return [left.y, right.y]; });
  async function court() {
    const box = await p.locator('#game').boundingBox();
    return [box.x + box.width * .7, box.y + box.height * .5];
  }

  await click('menuToggle');
  await click('matchHelp summary');
  assert.ok(await p.locator('#helpKeyboard').isVisible());
  assert.equal(await selected('mouseMoveKeys'), 'true');
  assert.equal(await p.locator('#mouseMoveP2Row').isVisible(), false);
  assert.equal(await p.locator('#helpMouseServe').isVisible(), false);
  await p.reload();
  await click('titleCampaignButton');
  let [x,y] = await court();
  const [start] = await tick();
  await p.mouse.click(x,y);
  assert.ok(await p.evaluate(() => waitingForServe), 'mouse is opt-in');
  await p.mouse.down();
  await p.mouse.move(x,y+40);
  await p.mouse.up();
  assert.equal((await tick())[0], start);
  await p.keyboard.down('w');
  assert.ok((await tick())[0] < start);
  await p.keyboard.up('w');
  await p.keyboard.down('ArrowDown');
  assert.equal((await tick())[0], start);
  await p.keyboard.up('ArrowDown');

  await p.reload();
  await click('menuToggle');
  await click('matchHelp summary');
  await click('mouseMoveDrag');
  assert.equal(await selected('mouseMoveDrag'), 'true');
  assert.ok(await p.locator('#helpMouseServe').isVisible());
  await p.reload();
  assert.equal(await p.evaluate(() => playerPreference('mousePlayer')), 1);
  await click('titleCampaignButton');
  [x,y] = await court();
  assert.ok(await p.evaluate(() => {
    const text = [];
    const draw = ctx.fillText;
    ctx.fillText = value => text.push(value);
    try { drawOverlay(); } finally { ctx.fillText = draw; }
    return text.includes(localizeText('Click to serve'));
  }), 'the court gives a mouse prompt');
  await p.mouse.move(x,y-55);
  await p.mouse.down();
  assert.equal((await tick())[0], start, 'no jump on grab');
  await p.mouse.move(x,y-25);
  await p.mouse.up();
  assert.ok(await p.evaluate(() => waitingForServe), 'drag does not serve');
  const [after] = await tick();
  assert.ok(after > start, 'quick drag follows the displacement, not the cursor position');
  await p.mouse.move(x,y-80);
  assert.equal((await tick())[0], after, 'hover does not move the paddle');
  await p.mouse.click(x,y,{button:'right'});
  assert.ok(await p.evaluate(() => waitingForServe));
  await p.mouse.click(x,y);
  assert.equal(await p.evaluate(() => waitingForServe), false);
  await p.keyboard.down('ArrowUp');
  assert.equal((await tick())[0], after, 'movement keys are inactive in mouse mode');
  await p.keyboard.up('ArrowUp');
  await p.mouse.down();
  await p.mouse.move(x,y-30);
  assert.ok((await tick())[0] < after);
  await p.mouse.move(1,1);
  await p.mouse.up();
  await tick();
  assert.ok(await p.evaluate(() => !mouseDrag && touchPaddleTargets.left === null && !paused),
    'release outside the court clears the target without clicking the toolbar');
  await p.evaluate(() => { gameOver = waitingForServe = true; syncRoyalUi(true); });
  await p.mouse.click(x,y);
  assert.equal(await p.evaluate(() => gameOver), false, 'click to retry');
  await click('matchPause');
  assert.ok(await p.evaluate(() => paused));
  await click('matchPause');
  assert.ok(await p.evaluate(() => !paused || hasResumeCountdown()));

  await p.reload();
  await click('titleLocalButton');
  await click('setupMenuButton');
  await click('matchHelp summary');
  await click('mouseMoveP2Drag');
  assert.equal(await selected('mouseMoveKeys'), 'true', 'only one mouse owner');
  assert.equal(await selected('mouseMoveP2Drag'), 'true');
  await p.evaluate(() => {
    startTwoPlayerMode(true,false);
    hideTitleScreen();
    waitingForServe = paused = false;
    setMenusVisible(false);
    gameWindowFocused = true;
  });
  [x,y] = await court();
  const [a,b] = await tick();
  await p.keyboard.down('w');
  await p.mouse.move(x,y);
  await p.mouse.down();
  await p.mouse.move(x,y+40);
  const [leftY,rightY] = await tick();
  assert.ok(leftY < a && rightY > b, 'simultaneous keys and drag');
  await p.keyboard.up('w');
  await p.evaluate(() => clearHeldInput());
  await p.mouse.move(x,y-10);
  await p.mouse.up();
  assert.deepEqual(await tick(), [leftY,rightY], 'focus loss cancels drag');

  for (const role of ['host','guest']) {
    const [center,speed] = await p.evaluate(role => {
      lanConnected = true;
      lanChannel = {readyState:'open'};
      lanRole = role;
      resetPaddles();
      return [left.y,PADDLE_SPEED];
    }, role);
    await p.mouse.move(x,y);
    await p.mouse.down();
    await p.mouse.move(x,y+90);
    const positions = await tick();
    const [own,other] = role === 'host' ? positions : positions.reverse();
    assert.ok(own > center && own <= center + speed && other === center, role + ' speed and paddle ownership');
    assert.ok(await p.evaluate(() => readLocalLanInput([]).targetY > 0));
    if (role === 'guest') await p.evaluate(() => sendGuestPaddleInput([]));
    await p.mouse.up();
    assert.equal(await p.evaluate(() => readLocalLanInput([]).targetY), null);
  }

  // A native guest can skip local prediction. Complete an entire drag between
  // ticks, then check the packets for the destination and following release.
  await p.mouse.move(x,y);
  await p.mouse.down();
  await p.mouse.move(x,y+55);
  await p.mouse.up();
  const targets = await p.evaluate(() => {
    const targets = [];
    lanChannel.send = data => {
      const message = JSON.parse(data);
      if (message.type === 'input') targets.push(message.targetY);
    };
    frame = 0;
    update();
    update();
    return targets;
  });
  assert.ok(targets[0] > 0 && targets[1] === null, 'short guest drag sends one target and releases it');
  await p.context().close();
}
