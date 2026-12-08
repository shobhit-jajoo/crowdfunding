// Merkle trees over SHA-256 commitments (hex strings).
//   leaf node  = SHA-256(0x00 || leafBytes)        — domain separation: an internal node can never be
//   inner node = SHA-256(0x01 || left || right)       passed off as a leaf (second-preimage defence)
// An unpaired node at the end of a level is PROMOTED unchanged (not duplicated), avoiding the
// duplicate-last-leaf ambiguity of Bitcoin's original design (CVE-2012-2459).
// Proofs list sibling hashes bottom-up with their side, so anyone can recompute the root.
import crypto from 'node:crypto';

const H = (...bufs) => crypto.createHash('sha256').update(Buffer.concat(bufs)).digest();
const LEAF = Buffer.from([0x00]);
const NODE = Buffer.from([0x01]);
const hex = (b) => b.toString('hex');

function assertHex(h) {
  if (!/^[0-9a-f]{64}$/.test(h)) throw new Error('Merkle leaves must be lowercase hex SHA-256 values');
}

export const leafNode = (leafHex) => { assertHex(leafHex); return H(LEAF, Buffer.from(leafHex, 'hex')); };
const innerNode = (l, r) => H(NODE, l, r);

/** Build all levels. levels[0] = leaf nodes, last level = [root]. */
export function buildTree(leavesHex) {
  if (!leavesHex.length) throw new Error('Cannot build a Merkle tree with no leaves');
  const levels = [leavesHex.map(leafNode)];
  while (levels.at(-1).length > 1) {
    const cur = levels.at(-1);
    const next = [];
    for (let i = 0; i < cur.length; i += 2) next.push(i + 1 < cur.length ? innerNode(cur[i], cur[i + 1]) : cur[i]);
    levels.push(next);
  }
  return { root: hex(levels.at(-1)[0]), levels };
}

/** Inclusion proof for leaf `index`: [{ side: 'left'|'right', hash }] from bottom to top. */
export function proofFor(levels, index) {
  const proof = [];
  let i = index;
  for (let lvl = 0; lvl < levels.length - 1; lvl++) {
    const nodes = levels[lvl];
    const sibling = i % 2 === 0 ? i + 1 : i - 1;
    if (sibling < nodes.length) proof.push({ side: i % 2 === 0 ? 'right' : 'left', hash: hex(nodes[sibling]) });
    // no sibling → node was promoted; nothing to add at this level
    i = Math.floor(i / 2);
  }
  return proof;
}

/** Recompute the root from a leaf and its proof. */
export function rootFromProof(leafHex, proof) {
  let node = leafNode(leafHex);
  for (const step of proof) {
    assertHex(step.hash);
    const sib = Buffer.from(step.hash, 'hex');
    node = step.side === 'left' ? innerNode(sib, node) : innerNode(node, sib);
  }
  return hex(node);
}

export const verifyProof = (leafHex, proof, rootHex) => {
  try { return rootFromProof(leafHex, proof) === rootHex; } catch { return false; }
};
