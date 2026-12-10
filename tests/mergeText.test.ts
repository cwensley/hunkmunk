import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseMergeSides, hasConflictMarkers, parseMergeText } from '../src/mergeText';

test('per-conflict choices preserve automatic merges, whitespace, CRLF, empty sides and final newlines', () => {
  const text = 'already merged\r\n<<<<<<< HEAD\r\nleft\r\n=======\r\nright\r\n>>>>>>> incoming\r\nbetween\r\n<<<<<<< HEAD\r\n=======\r\naddition\r\n>>>>>>> incoming\r\nno final newline';
  const parts = parseMergeText(text)!;
  assert.equal(parts.map(part => part.text).join(''), text);
  const conflicts = parts.filter(part => part.kind === 'conflict');
  assert.equal(conflicts.length, 2);
  assert.equal(chooseMergeSides(conflicts[0], true, false), 'left\r\n');
  assert.equal(chooseMergeSides(conflicts[0], false, true), 'right\r\n');
  assert.equal(chooseMergeSides(conflicts[0], true, true), 'left\r\nright\r\n');
  assert.equal(chooseMergeSides(conflicts[0], false, false), conflicts[0].text);
  assert.equal(chooseMergeSides(conflicts[1], true, false), '');
  const result = parts.map(part => part.kind === 'context' ? part.text : chooseMergeSides(part, true, true)).join('');
  assert.equal(result, 'already merged\r\nleft\r\nright\r\nbetween\r\naddition\r\nno final newline');
  assert.equal(hasConflictMarkers(result), false);
  assert.equal(hasConflictMarkers(text), true);
});

test('diff3/zdiff3 ancestors and custom-width markers are excluded from side choices', () => {
  const text = '<<<<<<<<<< ours\na\n|||||||||| base\nancestor\n==========\nb\n>>>>>>>>>> theirs\n';
  const [part] = parseMergeText(text)!;
  assert.equal(part.kind, 'conflict');
  if (part.kind !== 'conflict') return;
  assert.equal(part.left, 'a\n'); assert.equal(part.right, 'b\n');
  assert.equal(chooseMergeSides(part, true, true), 'a\nb\n');
  assert.equal(part.text, text);
});

test('malformed or nested markers are not offered as editable conflict blocks', () => {
  assert.equal(parseMergeText('<<<<<<< HEAD\na\n=======\nb\n'), null);
  assert.equal(parseMergeText('<<<<<<< HEAD\n<<<<<<< nested\na\n=======\nb\n>>>>>>> nested\n=======\nc\n>>>>>>> other\n'), null);
  assert.deepEqual(parseMergeText('already resolved\n'), [{ kind: 'context', text: 'already resolved\n' }]);
  assert.deepEqual(parseMergeText(''), []);
});
