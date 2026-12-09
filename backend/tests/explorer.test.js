// Offline check of the explorer's block decoding against two REAL consecutive blocks captured from the
// FundTrace network (tests/fixtures). Proves the backend's own hash recomputation matches Fabric's.
import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import protos from '@hyperledger/fabric-protos';
import { decodeBlock, blockHeaderHash } from '../src/services/explorer.service.js';

const meta = JSON.parse(readFileSync(new URL('./fixtures/blocks.json', import.meta.url)));
const raw = (n) => readFileSync(new URL(`./fixtures/block-${n}.bin`, import.meta.url));

test('recomputed block hashes match the peer and link block to block', () => {
  const prev = decodeBlock(raw(meta.previous));
  const cur = decodeBlock(raw(meta.current));
  assert.equal(cur.number, meta.current);
  assert.equal(cur.hash, meta.peer_current_hash, "our header hash == the peer's current block hash");
  assert.equal(cur.previous_hash, prev.hash, 'previous_hash links to the recomputed hash of the block before');
  assert.equal(prev.data_hash_valid, true);
  assert.equal(cur.data_hash_valid, true);
  const tx = cur.transactions[0];
  assert.match(tx.tx_id, /^[0-9a-f]{64}$/);
  assert.ok(['PlatformMSP', 'VerificationMSP', 'AuditorMSP'].includes(tx.submitter_msp), tx.submitter_msp);
  assert.ok(tx.function, 'function name decoded');
  assert.ok(tx.endorsed_by.length >= 2, 'endorsed by at least two organizations');
});

test('tampering with a transaction or the header is detected', () => {
  const block = protos.common.Block.deserializeBinary(raw(meta.current));
  const env = Buffer.from(block.getData().getDataList_asU8()[0]);
  env[env.length - 5] ^= 0x01; // flip one bit inside the transaction
  block.getData().setDataList([env]);
  const forged = decodeBlock(block.serializeBinary());
  assert.equal(forged.data_hash_valid, false, 'data hash no longer matches the transactions');

  const h = block.getHeader();
  assert.notEqual(blockHeaderHash(Number(h.getNumber()) + 1, h.getPreviousHash_asU8(), h.getDataHash_asU8()), meta.peer_current_hash,
    'a different block number gives a different header hash');
});
