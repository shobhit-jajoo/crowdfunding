'use strict';

/**
 * Organization-level access control for the FundTrace chaincode.
 *
 * Every transaction passes through `authorize()` (called from Contract.beforeTransaction), so the
 * rule is enforced by EVERY endorsing peer, in every org. A transaction that is not listed here is
 * denied (default-deny).
 *
 *   write  -> only the listed MSPs, and only client/admin identities (never peer/orderer certs)
 *   read   -> any of the three member organizations
 */

const PLATFORM = 'PlatformMSP';
const VERIFICATION = 'VerificationMSP';
const AUDITOR = 'AuditorMSP';
const MEMBERS = [PLATFORM, VERIFICATION, AUDITOR];

const POLICY = Object.freeze({
  // ---- writes (role-bound) ----
  RegisterCampaign:      { kind: 'write', orgs: [VERIFICATION] }, // campaign vetting = Verification org
  RegisterDonationProof: { kind: 'write', orgs: [PLATFORM] },
  RegisterDocumentHash:  { kind: 'write', orgs: [PLATFORM] },
  RegisterMerkleRoot:    { kind: 'write', orgs: [PLATFORM] },
  AnchorAuditHead:       { kind: 'write', orgs: [AUDITOR] },     // external tamper evidence = Auditor org
  RegisterMilestoneSubmission: { kind: 'write', orgs: [PLATFORM] },     // creator's evidence set, as received
  RecordMilestoneDecision:     { kind: 'write', orgs: [VERIFICATION] }, // reviewer approval / rejection
  RecordFundTransfer:          { kind: 'write', orgs: [PLATFORM] },     // payout reference (two-person confirmed)
  RecordCampaignCompletion:    { kind: 'write', orgs: [PLATFORM] },
  // ---- reads (any member) ----
  ReadCampaign:              { kind: 'read', orgs: MEMBERS },
  CampaignExists:            { kind: 'read', orgs: MEMBERS },
  ReadDonationProof:         { kind: 'read', orgs: MEMBERS },
  GetCampaignDonationProofs: { kind: 'read', orgs: MEMBERS },
  ReadDocumentHash:          { kind: 'read', orgs: MEMBERS },
  FindDocumentsByHash:       { kind: 'read', orgs: MEMBERS },
  ReadMerkleRoot:            { kind: 'read', orgs: MEMBERS },
  ReadAuditAnchor:           { kind: 'read', orgs: MEMBERS },
  GetLatestAuditAnchor:      { kind: 'read', orgs: MEMBERS },
  GetAuditStreams:           { kind: 'read', orgs: MEMBERS },
  GetAllCommitments:         { kind: 'read', orgs: MEMBERS },
  ReadMilestoneSubmission:   { kind: 'read', orgs: MEMBERS },
  ReadMilestoneDecision:     { kind: 'read', orgs: MEMBERS },
  ReadFundTransfer:          { kind: 'read', orgs: MEMBERS },
  ReadCampaignCompletion:    { kind: 'read', orgs: MEMBERS },
  GetCampaignTimeline:       { kind: 'read', orgs: MEMBERS },
  GetAccessPolicy:           { kind: 'read', orgs: MEMBERS },
  WhoAmI:                    { kind: 'read', orgs: MEMBERS },
  // Contract metadata (used by tooling); harmless.
  'org.hyperledger.fabric:GetMetadata': { kind: 'read', orgs: MEMBERS },
});

const WRITE_ROLES = ['client', 'admin'];

/** Role OU of the caller's certificate (NodeOUs): client | admin | peer | orderer | ''. */
function callerRole(ctx) {
  // getID(): "x509::<subject DN>::<issuer DN>"; subject DN looks like "/C=US/.../OU=client/CN=User1@..."
  const id = ctx.clientIdentity.getID();
  const subject = id.split('::')[1] || '';
  const ous = [...subject.matchAll(/\/OU=([^/]+)/g)].map((m) => m[1].toLowerCase());
  return ['admin', 'client', 'peer', 'orderer'].find((r) => ous.includes(r)) || '';
}

function functionName(ctx) {
  const { fcn } = ctx.stub.getFunctionAndParameters();
  // A namespaced call looks like "FundTraceContract:RegisterCampaign"; the system metadata call keeps its prefix.
  if (fcn.startsWith('org.hyperledger.fabric:')) return fcn;
  const i = fcn.lastIndexOf(':');
  return i >= 0 ? fcn.slice(i + 1) : fcn;
}

function authorize(ctx) {
  const fn = functionName(ctx);
  const rule = POLICY[fn];
  const msp = ctx.clientIdentity.getMSPID();
  if (!rule) throw new Error(`ACCESS DENIED: ${fn} is not an allowed transaction`);
  if (!rule.orgs.includes(msp)) {
    throw new Error(`ACCESS DENIED: ${msp} may not call ${fn} (allowed: ${rule.orgs.join(', ')})`);
  }
  if (rule.kind === 'write') {
    const role = callerRole(ctx);
    if (!WRITE_ROLES.includes(role)) throw new Error(`ACCESS DENIED: identity role '${role || 'none'}' may not submit ${fn}`);
  }
  return { fn, msp, role: callerRole(ctx) };
}

function describePolicy() {
  return Object.fromEntries(Object.entries(POLICY)
    .filter(([k]) => !k.startsWith('org.hyperledger'))
    .map(([k, v]) => [k, { kind: v.kind, orgs: [...v.orgs] }]));
}

module.exports = { authorize, callerRole, describePolicy, MEMBERS, PLATFORM, VERIFICATION, AUDITOR };
