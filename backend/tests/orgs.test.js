// Phase 5 — role-bound organizations, offline checks (the live network checks are in tests/live/).
//  1. The chaincode's authorization rule (chaincode/fundtrace/lib/access.js) as a full matrix:
//     every transaction × every org × every certificate role.
//  2. The backend routes each write to the identity of the org the chaincode allows (no drift).
import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { TX_ORG } from '../src/fabric/fabricService.js';
import { config } from '../src/config/env.js';

const require = createRequire(import.meta.url);
const access = require('../../chaincode/fundtrace/lib/access.js');

const ORGS = ['PlatformMSP', 'VerificationMSP', 'AuditorMSP'];
const policy = access.describePolicy();
const WRITES = Object.entries(policy).filter(([, r]) => r.kind === 'write').map(([fn]) => fn);
const READS = Object.entries(policy).filter(([, r]) => r.kind === 'read').map(([fn]) => fn);

// Minimal fake of the Fabric ctx the rule reads.
function ctx(fn, msp, role = 'client') {
  return {
    stub: { getFunctionAndParameters: () => ({ fcn: fn, params: [] }) },
    clientIdentity: {
      getMSPID: () => msp,
      getID: () => `x509::/C=US/ST=California/L=San Francisco/OU=${role}/CN=User1@x.fundtrace.net::/C=US/CN=ca.x.fundtrace.net`,
    },
  };
}
const allowed = (fn, msp, role) => { try { access.authorize(ctx(fn, msp, role)); return true; } catch { return false; } };

test('each write transaction is owned by exactly one organization (role-bound authority)', () => {
  assert.deepEqual(policy.RegisterCampaign.orgs, ['VerificationMSP']);
  assert.deepEqual(policy.RegisterDonationProof.orgs, ['PlatformMSP']);
  assert.deepEqual(policy.RegisterDocumentHash.orgs, ['PlatformMSP']);
  assert.deepEqual(policy.RegisterMerkleRoot.orgs, ['PlatformMSP']);
  assert.deepEqual(policy.AnchorAuditHead.orgs, ['AuditorMSP']);
  for (const fn of WRITES) assert.equal(policy[fn].orgs.length, 1, `${fn} must have a single owner`);
});

test('authorization matrix: writes only by the owning org, reads by every member org', () => {
  for (const fn of WRITES) {
    for (const msp of ORGS) {
      const expect = policy[fn].orgs.includes(msp);
      assert.equal(allowed(fn, msp, 'client'), expect, `${msp} client -> ${fn}`);
      assert.equal(allowed(fn, msp, 'admin'), expect, `${msp} admin -> ${fn}`);
    }
  }
  for (const fn of READS) for (const msp of ORGS) assert.ok(allowed(fn, msp), `${msp} may read ${fn}`);
});

test('peer and orderer certificates can never submit writes, even from the owning org', () => {
  for (const fn of WRITES) {
    const owner = policy[fn].orgs[0];
    assert.equal(allowed(fn, owner, 'peer'), false, `${owner} peer cert -> ${fn}`);
    assert.equal(allowed(fn, owner, 'orderer'), false, `${owner} orderer cert -> ${fn}`);
  }
});

test('non-member organizations and unknown transactions are denied (default-deny)', () => {
  for (const fn of [...WRITES, ...READS]) {
    assert.equal(allowed(fn, 'OrdererMSP'), false, `OrdererMSP -> ${fn}`);
    assert.equal(allowed(fn, 'Org1MSP'), false, `Org1MSP (old test network) -> ${fn}`);
  }
  assert.equal(allowed('DeleteEverything', 'PlatformMSP'), false);
  assert.equal(allowed('_get', 'PlatformMSP'), false);
  assert.throws(() => access.authorize(ctx('RegisterCampaign', 'PlatformMSP')), /ACCESS DENIED: PlatformMSP may not call RegisterCampaign/);
});

test('namespaced calls (Contract:Function) are checked against the same rule', () => {
  assert.equal(allowed('FundTraceContract:RegisterCampaign', 'VerificationMSP'), true);
  assert.equal(allowed('FundTraceContract:RegisterCampaign', 'PlatformMSP'), false);
});

test('backend signs every write with the identity of the org the chaincode allows (no drift)', () => {
  assert.deepEqual(Object.keys(TX_ORG).sort(), [...WRITES].sort(), 'every chaincode write has a backend signer and vice versa');
  for (const [fn, org] of Object.entries(TX_ORG)) {
    assert.deepEqual([config.fabric.orgs[org].mspId], policy[fn].orgs, `${fn} signed by ${org}`);
  }
});
