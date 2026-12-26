import './dom-stub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { S } from '../src/store.js';
import { layoutOf, nest, groupsOf, list, list as list_ } from '../src/views/list.js';
import { N } from '../src/nav.js';

test('layoutOf: the profile override wins, otherwise the Todoist view style decides', () => {
  S.st = { lists: { a: { viewStyle: 'board' }, b: { viewStyle: 'calendar' }, c: { viewStyle: 'list' } } };
  S.profile = {};
  assert.deepEqual(['a', 'b', 'c'].map(layoutOf), ['columns', 'agenda', 'grouped']);
  S.profile = { listLayout: { a: 'agenda', b: 'auto' } };
  assert.deepEqual(['a', 'b', 'c'].map(layoutOf), ['agenda', 'agenda', 'grouped']);
  S.st = { lists: { a: { viewStyle: 'surprise' }, b: {} } };
  S.profile = {};
  assert.deepEqual(['a', 'b'].map(layoutOf), ['grouped', 'grouped']); // an unknown or missing view style falls back to grouped
});

test('nest: sub-tasks follow their parent; one whose parent is missing stays a normal row', () => {
  const p = { id: 'p' }, k1 = { id: 'k1', parentId: 'p' }, q = { id: 'q' }, k2 = { id: 'k2', parentId: 'p' }, orphan = { id: 'o', parentId: 'gone' };
  assert.deepEqual(nest([p, q, k1, orphan, k2]), [[p, 0], [k1, 1], [k2, 1], [q, 0], [orphan, 0]]);
});

test('nest: a sub-sub-task is kept (shown at the sub-task indent), and ids named like object keys are plain ids', () => {
  const p = { id: 'p' }, k = { id: 'k', parentId: 'p' }, g = { id: 'g', parentId: 'k' }, c = { id: 'c', parentId: 'constructor' };
  assert.deepEqual(nest([p, k, g, c]), [[p, 0], [k, 1], [g, 1], [c, 0]]);
});

test('nest: empty input gives no rows', () => assert.deepEqual(nest([]), []));

test('groupsOf: "Other" exists when only a checked item lacks a store, and not when nothing is loose', () => {
  const secs = [{ id: 's1', name: 'Store' }];
  const titles = (open, done) => groupsOf(secs, open, done).map((g) => g.title);
  assert.deepEqual(titles([], [{ id: 'd' }]), ['Store', 'Other']);
  assert.deepEqual(titles([], [{ id: 'd', sectionId: 'gone' }]), ['Store', 'Other']);
  assert.deepEqual(titles([{ id: 'o' }], []), ['Store', 'Other']);
  assert.deepEqual(titles([{ id: 'o', sectionId: 's1' }], [{ id: 'd', sectionId: 's1' }]), ['Store']);
  assert.deepEqual(groupsOf([], [{ id: 'o' }], []).map((g) => g.title), [null]);
});

test('list: an empty list with no stores says "All done" once, not "Nothing needed" too', () => {
  S.st = { today: '2026-10-21', stale: {}, lists: { todos: { items: [], sections: [] } } };
  S.profile = {};
  N.params = { list: 'todos' };
  const text = list().textContent;
  assert.match(text, /All done/);
  assert.doesNotMatch(text, /Nothing needed/);
  S.st.lists.todos.sections = [{ id: 's1', name: 'Store' }];
  S.st.lists.todos.items = [{ id: 'i', content: 'x', sectionId: 'other' }];
  S.st.lists.todos.sections.push({ id: 'other', name: 'Other store' });
  assert.match(list().textContent, /Nothing needed/); // an empty store beside a full one keeps it
  S.st.lists.todos.items = [];
  S.st.stale = { lists: true };
  assert.doesNotMatch(list().textContent, /put your feet up/); // an out-of-date list is not cheered
});

test('list: a list known to be empty gets the drawing and line; offline or filtered it does not', () => {
  S.profile = {};
  const show = (name, list, params) => {
    S.st = { today: '2026-10-21', stale: {}, lists: { [name]: { items: [], sections: [], ...list } } };
    N.params = { list: name, ...params };
    return list_().textContent;
  };
  assert.match(show('todos'), /All doneNothing left\. Go put your feet up\./);
  assert.equal(show('todos').match(/All done/g).length, 1);
  assert.match(show('groceries', { viewStyle: 'board', sections: [{ id: 's1', name: 'Store' }] }), /Fully stockedAdd things as you run out\./);
  assert.doesNotMatch(show('todos', { items: [{ id: 'i', content: 'x' }] }, { filter: 'today' }), /put your feet up/); // filtered to nothing, not empty
  S.offline = true;
  try { assert.doesNotMatch(show('todos'), /put your feet up/); } finally { S.offline = false; }
});
