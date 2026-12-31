import type { Player } from '../../connection/domain/player.ts';
import { retried } from '../../connection/domain/retriedCommand.ts';
import type { CommandRun } from '../../connection/domain/retriedCommand.ts';
import { defaultPowerPolicy } from '../../power/application/playerPowerCommands.ts';
import type { PowerPolicy } from '../../power/application/playerPowerCommands.ts';
import { untilAwakeFor, wakeUp } from '../../power/domain/playerPower.ts';

export interface HomePolicy extends PowerPolicy {
  settleAfterWakeMs: number;
}

export const defaultHomePolicy: HomePolicy = { ...defaultPowerPolicy, settleAfterWakeMs: 3_000 };

export function showPlayerHome(player: Player, run: CommandRun, policy: HomePolicy = defaultHomePolicy): Promise<void> {
  return retried(() => showHomeOnce(player, run, policy), run, policy);
}

async function showHomeOnce(player: Player, { signal, onStep }: CommandRun, policy: HomePolicy): Promise<void> {
  await wakeUp(player, { ...policy, signal });
  await untilAwakeFor(policy.settleAfterWakeMs, player, signal);
  await player.pressKey('home');
  onStep('Home key sent');
}
