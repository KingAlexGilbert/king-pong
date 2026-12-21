import assert from 'node:assert/strict';

// Real mouse input exercises pointer capture. Keep physics deterministic by
// ticking explicitly, including gestures completed between simulation frames.
export async function checkMouseControls(page, platform) {
  const p = await page(platform);
  p.setDefaultTimeout(5000);
  const click = id => p.locator('#' + id).click();
  const tick = () => p.evaluate(() => { updatePlayerPaddles([]); return [left.y, right.y]; });
  async function court() {
    const box = await p.locator('#game').boundingBox();
    return [box.x + box.width * .7, box.y + box.height * .5];
  }

  await click('menuToggle');
  await click('matchHelp summary');
  assert.ok(await p.locator('#helpKeyboard').isVisible());
  assert.equal(await p.locator('#helpKeyboard button').count(), 0);
  assert.match(await p.locator('#helpMoveKeys').innerText(), /W\/S/);
  assert.match(await p.locator('#helpMouseDrag').innerText(), /left mouse button/);
  // An old save should never keep either input disabled.
  await p.evaluate(() => { saveData.mousePlayer = 1; saveProgressNow(); });
  await p.reload();
  await click('titleCampaignButton');
  let [x,y] = await court();
  const [start] = await tick();
  await p.keyboard.down('w');
  assert.ok((await tick())[0] < start);
  await p.keyboard.up('w');
  await p.keyboard.down('ArrowDown');
  assert.equal((await tick())[0], start);
  await p.keyboard.up('ArrowDown');

  assert.ok(await p.evaluate(() => {
    const text = [];
    const draw = ctx.fillText;
    ctx.fillText = value => text.push(value);
    try { drawOverlay(); } finally { ctx.fillText = draw; }
    return text.includes(localizeText('Click or press Space to serve'));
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
  async function shakyClick() {
    await p.mouse.move(x,y);
    await p.mouse.down();
    await p.mouse.move(x+4,y+1);
    await p.mouse.up();
  }
  await shakyClick();
  assert.equal(await p.evaluate(() => waitingForServe), false, 'minor jitter still serves');
  await p.keyboard.down('ArrowUp');
  assert.ok((await tick())[0] < after, 'keyboard works immediately after dragging');
  await p.keyboard.up('ArrowUp');
  await p.mouse.down();
  await p.mouse.move(x,y-30);
  const [dragY] = await tick();
  assert.ok(dragY < start);
  await p.keyboard.down('s');
  assert.ok((await tick())[0] > dragY, 'keyboard takes over a held drag');
  await p.keyboard.up('s');
  await p.mouse.up();
  await p.mouse.down();
  await p.mouse.move(1,1);
  await p.mouse.up();
  await tick();
  assert.ok(await p.evaluate(() => !mouseDrag && touchPaddleTargets.left === null && !paused),
    'release outside the court clears the target without clicking the toolbar');
  await p.evaluate(() => { left.score = currentLevel().goal - 1; pointForPlayer(); syncRoyalUi(true); });
  assert.ok(await p.evaluate(() => levelCleared));
  await shakyClick();
  assert.deepEqual(await p.evaluate(() => [levelIndex, levelCleared, waitingForServe]), [1,false,true],
    'one click continues exactly one level without serving');
  const box = await p.locator('#game').boundingBox();
  await p.mouse.click(box.x > 10 ? box.x/2 : x, y);
  assert.equal(await p.evaluate(() => waitingForServe), false, 'serve from the play area');
  await p.evaluate(() => { right.score = currentLevel().goal - 1; pointForCpu(); syncRoyalUi(true); });
  assert.ok(await p.evaluate(() => gameOver));
  await p.mouse.click(x,y);
  assert.deepEqual(await p.evaluate(() => [gameOver,waitingForServe]), [false,true], 'click to retry');
  await p.mouse.click(x,y);
  await click('matchPause');
  assert.ok(await p.evaluate(() => paused));
  await p.mouse.click(x,y);
  assert.ok(await p.evaluate(() => hasResumeCountdown()), 'click to resume');
  await p.mouse.click(x,y);
  assert.ok(await p.evaluate(() => hasResumeCountdown()), 'click cannot skip the countdown');

  await p.reload();
  await click('titleLocalButton');
  await click('setupMenuButton');
  await click('matchHelp summary');
  assert.match(await p.locator('#helpMouseDrag').innerText(), /your half/);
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
  await p.mouse.move(100,y+40);
  const [leftY,rightY] = await tick();
  assert.ok(leftY < a && rightY > b, 'simultaneous keys and drag');
  await p.keyboard.up('w');
  await p.evaluate(() => clearHeldInput());
  await p.mouse.move(x,y-10);
  await p.mouse.up();
  assert.deepEqual(await tick(), [leftY,rightY], 'focus loss cancels drag');

  await p.mouse.move(180,y);
  await p.mouse.down();
  await p.mouse.move(x,y+40);
  const [newLeft,newRight] = await tick();
  assert.ok(newLeft > leftY && newRight === rightY, 'grab on left stays left after crossing center');
  await p.mouse.up();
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
