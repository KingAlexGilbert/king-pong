// Compare the production simulation in this tree to a separate trusted checkout.
// Run with Node 24, e.g. node tools/compare-campaign.mjs ../king-pong-before
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {campaignSimulation} from '../tests/helpers/campaign-simulation.mjs';
import {builds} from '../tests/helpers/game-source.mjs';

if (!process.argv[2]) throw new Error('Provide the path to a trusted baseline checkout');
const old = await import(pathToFileURL(resolve(process.argv[2], 'tests/helpers/campaign-simulation.mjs')));
const ticks = 1200;
const trace = `
  function traceArena(level) {
    simulationSeed = 1009 + level * 997;
    frame = 0;
    mode = 1;
    activeCampaign = Math.floor(level / 6);
    levelIndex = level % 6;
    matchArenaId = level;
    hazards = currentLevel().hazards.map((h, id) => ({...h, id, hitFlash: 0}));
    left.score = right.score = 0;
    left.y = right.y = 208;
    resetBall(1, false);
    const states = [];
    for (let i = 0; i < ${ticks}; i++) {
      frame++;
      // Continue the same drill after a win so every arena gets equal time.
      if (gameOver || levelCleared) {
        left.score = right.score = 0;
        paused = gameOver = levelCleared = campaignCleared = false;
        resetBall(1, false);
      }
      if (waitingForServe) waitingForServe = false;
      if (ball.vx < 0) {
        const target = ball.y + BALL_HALF - PADDLE_H / 2;
        left.y = clamp(left.y + clamp((target - left.y) * .1, -4, 4), 0, H - PADDLE_H);
      }
      updateHazards();
      updateRoyalPowerups();
      updateCPU();
      updateBall();
      states.push(JSON.stringify([frame, left, right, ball, hazards, royalPickup, royalSplitBall,
        royalGuards, royalRallyTick, gameOver, levelCleared, simulationSeed]));
    }
    return states;
  }
`;

function simulate(factory, platform, level) {
  const h = factory(platform);
  h.run(trace);
  return h.run(`traceArena(${level})`);
}

for (const platform of Object.keys(builds)) {
  const digest = createHash('sha256');
  for (let level = 0; level < 18; level++) {
    const before = simulate(old.campaignSimulation, platform, level);
    const after = simulate(campaignSimulation, platform, level);
    for (let tick = 0; tick < ticks; tick++) {
      assert.equal(after[tick], before[tick], `${platform} level ${level + 1}, tick ${tick + 1}`);
      digest.update(after[tick]);
    }
  }
  console.log(platform, 18 * ticks, 'matching ticks', digest.digest('hex'));
}
