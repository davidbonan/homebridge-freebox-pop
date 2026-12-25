import assert from 'node:assert/strict';
import { test } from 'node:test';
import { watchChannel } from '../../../src/channels/watching/application/watchChannel.ts';
import { FakePlayer, commandRun, instantPower } from '../../player/fakePlayer.ts';

const TF1 = 536;
const TF1_LINK = 'https://oq.ee/channel/536/play';
const quickWatch = { ...instantPower, settleAfterWakeMs: 0, reopenAfterWakeMs: [20, 40], launchTimeoutMs: 0 };
const watchTf1 = () => ({ ...commandRun(), channelId: TF1 });

test('opens the channel three times on a player it had to wake', async () => {
  const player = new FakePlayer({ isPowered: false });

  await watchChannel(player, watchTf1(), quickWatch);

  assert.deepEqual(player.commands, ['power', TF1_LINK, TF1_LINK, TF1_LINK]);
});

test('opens the channel three times when a retry follows the wake', async () => {
  const player = new FakePlayer({ isPowered: false, failedLinkWrites: 1 });

  await watchChannel(player, watchTf1(), quickWatch);

  assert.deepEqual(player.commands, ['power', TF1_LINK, TF1_LINK, TF1_LINK]);
});

test('leaves a player put to sleep between two openings alone', async () => {
  const player = new FakePlayer({ isPowered: false });

  const watching = watchChannel(player, watchTf1(), quickWatch);
  setTimeout(() => void player.pressKey('power'), 10);
  await watching;

  assert.deepEqual(player.commands, ['power', TF1_LINK, 'power']);
});

test('never presses power on a running player', async () => {
  const player = new FakePlayer({ isPowered: true });

  await watchChannel(player, watchTf1(), quickWatch);

  assert.deepEqual(player.commands, [TF1_LINK]);
});

test('retries when the channel link cannot be sent', async () => {
  const player = new FakePlayer({ isPowered: true, failedLinkWrites: 2 });

  await watchChannel(player, watchTf1(), quickWatch);

  assert.deepEqual(player.commands, [TF1_LINK]);
});

test('gives up after the allowed attempts when OQEE never shows', async () => {
  const player = new FakePlayer({ isPowered: true, opensOqee: false });

  await assert.rejects(watchChannel(player, watchTf1(), quickWatch), /OQEE did not come to the foreground/);

  assert.equal(player.commands.length, quickWatch.attempts);
});
