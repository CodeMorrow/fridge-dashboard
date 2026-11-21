import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../src/store.js';
import { layoutOf, nest } from '../src/views/list.js';

test('layoutOf: the profile override wins, otherwise the Todoist view style decides', () => {
  S.st = { lists: { a: { viewStyle: 'board' }, b: { viewStyle: 'calendar' }, c: { viewStyle: 'list' } } };
  S.profile = {};
  assert.deepEqual(['a', 'b', 'c'].map(layoutOf), ['columns', 'agenda', 'grouped']);
  S.profile = { listLayout: { a: 'agenda', b: 'auto' } };
  assert.deepEqual(['a', 'b', 'c'].map(layoutOf), ['agenda', 'agenda', 'grouped']);
});

test('nest: sub-tasks follow their parent; one whose parent is missing stays a normal row', () => {
  const p = { id: 'p' }, k1 = { id: 'k1', parentId: 'p' }, q = { id: 'q' }, k2 = { id: 'k2', parentId: 'p' }, orphan = { id: 'o', parentId: 'gone' };
  assert.deepEqual(nest([p, q, k1, orphan, k2]), [[p, 0], [k1, 1], [k2, 1], [q, 0], [orphan, 0]]);
});
