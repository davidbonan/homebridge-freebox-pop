import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PlayerAddress } from '../../../src/player/connection/domain/playerAddress.ts';

function unansweredAt(host: string): PlayerAddress {
  const address = new PlayerAddress(host);
  address.markUnanswered();
  return address;
}

test('an unanswered player is looked for at the address it announces', () => {
  const address = unansweredAt('192.168.1.200');

  address.moveAmong(['192.168.1.64']);

  assert.equal(address.host(), '192.168.1.64');
});

test('another player refusing our keys sends the search on to the next announced address', () => {
  const address = unansweredAt('192.168.1.200');
  address.moveAmong(['192.168.1.70', '192.168.1.64']);
  address.markUnanswered();

  address.moveAmong(['192.168.1.70', '192.168.1.64']);

  assert.equal(address.host(), '192.168.1.64');
});

test('a player announced nowhere keeps being tried at its last address', () => {
  const address = unansweredAt('192.168.1.200');

  address.moveAmong([]);

  assert.equal(address.host(), '192.168.1.200');
});

test('once every announced address went unanswered, the search starts over', () => {
  const address = unansweredAt('192.168.1.200');
  address.moveAmong(['192.168.1.64']);
  address.markUnanswered();
  address.moveAmong(['192.168.1.64']);
  address.markUnanswered();

  address.moveAmong(['192.168.1.200', '192.168.1.64']);

  assert.equal(address.host(), '192.168.1.200');
});
