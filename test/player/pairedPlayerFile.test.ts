import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readPairedPlayer, writePairedHost, writePairedPlayer } from '../../src/player/pairedPlayerFile.ts';

const RENEWED_PAIRING = { host: '192.168.1.200', credentials: { key: 'renewed key', cert: 'renewed cert' } };

test('following the player to a new address keeps the pairing renewed meanwhile', async () => {
  const storagePath = await mkdtemp(path.join(tmpdir(), 'freebox-pop-'));
  await writePairedPlayer(storagePath, RENEWED_PAIRING);

  await writePairedHost(storagePath, '192.168.1.64');

  assert.deepEqual(await readPairedPlayer(storagePath), { ...RENEWED_PAIRING, host: '192.168.1.64' });
});
