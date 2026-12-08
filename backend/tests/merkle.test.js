import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildTree, proofFor, verifyProof, rootFromProof, leafNode } from '../src/utils/merkle.js';

const h = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const leaves = (n) => Array.from({ length: n }, (_, i) => h(`donation-${i}`));

test('every leaf of trees with 1..33 leaves proves into the root', () => {
  for (let n = 1; n <= 33; n++) {
    const ls = leaves(n);
    const { root, levels } = buildTree(ls);
    for (let i = 0; i < n; i++) assert.ok(verifyProof(ls[i], proofFor(levels, i), root), `n=${n} i=${i}`);
    assert.ok(proofFor(levels, 0).length <= Math.ceil(Math.log2(n)), 'proof size is O(log n)');
  }
});

test('single leaf: root is the domain-separated leaf hash (never the raw value)', () => {
  const [l] = leaves(1);
  assert.equal(buildTree([l]).root, leafNode(l).toString('hex'));
  assert.notEqual(buildTree([l]).root, l);
});

test('tampering with the leaf, a sibling, a side, or the root is detected', () => {
  const ls = leaves(7);
  const { root, levels } = buildTree(ls);
  const proof = proofFor(levels, 3);
  assert.ok(!verifyProof(h('forged'), proof, root));
  const badSib = proof.map((s, i) => (i === 0 ? { ...s, hash: h('x') } : s));
  assert.ok(!verifyProof(ls[3], badSib, root));
  const badSide = proof.map((s, i) => (i === 0 ? { ...s, side: s.side === 'left' ? 'right' : 'left' } : s));
  assert.ok(!verifyProof(ls[3], badSide, root));
  assert.ok(!verifyProof(ls[3], proof, h('other-root')));
  assert.ok(!verifyProof(ls[3], [{ side: 'left', hash: 'zz' }], root), 'malformed proof rejected');
});

test('second-preimage defence: an internal node cannot be presented as a leaf', () => {
  const ls = leaves(4);
  const { root, levels } = buildTree(ls);
  // Attacker claims the internal node H(leaf0,leaf1) is itself a "leaf" and supplies its real sibling.
  const internal = levels[1][0].toString('hex');
  const attackerProof = [{ side: 'right', hash: levels[1][1].toString('hex') }];
  assert.notEqual(rootFromProof(internal, attackerProof), root, '0x00 leaf prefix makes this fail');
});

test('odd levels promote (not duplicate) the last node: [a,b,c] differs from [a,b,c,c]', () => {
  const [a, b, c] = leaves(3);
  assert.notEqual(buildTree([a, b, c]).root, buildTree([a, b, c, c]).root);
});
