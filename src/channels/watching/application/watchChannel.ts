import { setTimeout as sleep } from 'node:timers/promises';
import type { Player } from '../../../player/connection/domain/player.ts';
import { retried } from '../../../player/connection/domain/retriedCommand.ts';
import type { CommandRun, RetryPolicy } from '../../../player/connection/domain/retriedCommand.ts';
import { wakeUp } from '../../../player/power/domain/playerPower.ts';
import { OQEE_APP, oqeeChannelLink } from '../domain/oqee.ts';

export interface WatchRequest extends CommandRun {
  channelId: number;
}

export interface WatchPolicy extends RetryPolicy {
  connectTimeoutMs: number;
  powerTimeoutMs: number;
  settleAfterWakeMs: number;
  reopenAfterWakeMs: number[];
  launchTimeoutMs: number;
}

export const defaultWatchPolicy: WatchPolicy = {
  attempts: 4,
  retryDelayMs: 2_000,
  connectTimeoutMs: 20_000,
  powerTimeoutMs: 15_000,
  settleAfterWakeMs: 3_000,
  reopenAfterWakeMs: [13_000, 30_000],
  launchTimeoutMs: 15_000,
};

export function watchChannel(
  player: Player,
  request: WatchRequest,
  policy: WatchPolicy = defaultWatchPolicy,
): Promise<void> {
  return retried(() => tuneOnce(player, request, policy), request, policy);
}

async function tuneOnce(player: Player, request: WatchRequest, policy: WatchPolicy): Promise<void> {
  const { signal } = request;
  await wakeUp(player, { ...policy, signal });
  await untilAwakeFor(policy.settleAfterWakeMs, player, signal);
  // OQEE resuming from standby goes back to its last channel and drops an early link
  const reopenings = policy.reopenAfterWakeMs.filter((afterWakeMs) => afterWakeMs > msSinceWake(player));
  await openChannel(player, request, policy);

  for (const afterWakeMs of reopenings) {
    await untilAwakeFor(afterWakeMs, player, signal);
    if (isAsleep(player)) return request.onStep('player put to sleep meanwhile, channel not reopened');
    await openChannel(player, request, policy);
  }
}

async function untilAwakeFor(durationMs: number, player: Player, signal: AbortSignal): Promise<void> {
  await sleep(Math.max(0, durationMs - msSinceWake(player)), undefined, { signal });
}

function msSinceWake(player: Player): number {
  const { awakeSince } = player.state();
  return awakeSince === undefined ? Infinity : Date.now() - awakeSince;
}

function isAsleep(player: Player): boolean {
  const { isReady, isPowered } = player.state();
  return isReady && !isPowered;
}

async function openChannel(player: Player, request: WatchRequest, policy: WatchPolicy): Promise<void> {
  const { channelId, signal, onStep } = request;
  await player.openLink(oqeeChannelLink(channelId));
  onStep(`channel ${channelId} link sent, player awake for ${Math.round(msSinceWake(player) / 1_000)} s`);
  await player.waitUntil((state) => state.foregroundApp === OQEE_APP, {
    timeoutMs: policy.launchTimeoutMs,
    signal,
    failure: 'OQEE did not come to the foreground',
  });
}
