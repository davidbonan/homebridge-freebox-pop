import { setTimeout as sleep } from 'node:timers/promises';
import type { Player, PlayerState } from '../../connection/domain/player.ts';

export interface PowerWait {
  connectTimeoutMs: number;
  powerTimeoutMs: number;
  signal: AbortSignal;
}

const UNINTERRUPTED = new AbortController().signal;

export function wakeUp(player: Player, wait: PowerWait): Promise<void> {
  return togglePowerUnless(player, (state) => state.isPowered, wait);
}

export function putToSleep(player: Player, wait: PowerWait): Promise<void> {
  return togglePowerUnless(player, (state) => !state.isPowered, wait);
}

export async function untilAwakeFor(durationMs: number, player: Player, signal: AbortSignal): Promise<void> {
  await sleep(Math.max(0, durationMs - msSinceWake(player)), undefined, { signal });
}

export function msSinceWake(player: Player): number {
  const { awakeSince } = player.state();
  return awakeSince === undefined ? Infinity : Date.now() - awakeSince;
}

async function togglePowerUnless(
  player: Player,
  isReached: (state: PlayerState) => boolean,
  { connectTimeoutMs, powerTimeoutMs, signal }: PowerWait,
): Promise<void> {
  const isReady = (state: PlayerState) => state.isReady;
  await player.waitUntil(isReady, { timeoutMs: connectTimeoutMs, signal, failure: 'player unreachable' });
  if (isReached(player.state())) return;

  await player.pressKey('power');
  // POWER is a toggle: whoever takes over before the new state is reported would press it back
  await player.waitUntil(isReached, {
    timeoutMs: powerTimeoutMs,
    signal: UNINTERRUPTED,
    failure: 'player did not change power state',
  });
  signal.throwIfAborted();
}
