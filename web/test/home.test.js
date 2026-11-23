import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../src/store.js';
import { chips } from '../src/views/home.js';

const text = (e) => (e.kids || []).map((k) => k.text ?? '').join('');

test('chips: the game logo does not use up a chip slot', () => {
  S.game = 'a';
  S.profile = { gameDay: { a: { label: 'Game day' } } };
  S.st = { headsUp: [{ label: 'Heads up' }, { label: 'Second' }], countdowns: [] };
  const c = chips();
  assert.equal(c.length, 3); // logo + label chip + one more chip
  assert.deepEqual(c.slice(1).map(text), ['Game day', 'Heads up']);
});

test('chips: without a game there are at most two chips', () => {
  S.game = null;
  S.profile = {};
  S.st = { headsUp: [{ label: 'A' }, { label: 'B' }, { label: 'C' }], countdowns: [] };
  assert.deepEqual(chips().map(text), ['A', 'B']);
});
