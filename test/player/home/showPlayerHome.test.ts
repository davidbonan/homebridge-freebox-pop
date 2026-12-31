import assert from 'node:assert/strict';
import { test } from 'node:test';
import { showPlayerHome } from '../../../src/player/home/application/showPlayerHome.ts';
import { FakePlayer, commandRun, instantPower } from '../fakePlayer.ts';

const instantHome = { ...instantPower, settleAfterWakeMs: 0 };

test('goes home on a running player without pressing power', async () => {
  const player = new FakePlayer({ isPowered: true });

  await showPlayerHome(player, commandRun(), instantHome);

  assert.deepEqual(player.commands, ['home']);
});

test('wakes a sleeping player before going home', async () => {
  const player = new FakePlayer({ isPowered: false });

  await showPlayerHome(player, commandRun(), instantHome);

  assert.deepEqual(player.commands, ['power', 'home']);
});
