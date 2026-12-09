// Low-level Hyperledger Fabric Gateway connections (gRPC + TLS), one per organization identity.
// Each organization connects to ITS OWN peer as its gateway; that peer collects the other org's
// endorsement (2-of-3 policy) over the Fabric network via service discovery.
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { createPrivateKey } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../config/env.js';

export const ORGS = Object.freeze(['platform', 'verification', 'auditor']);

export function orgFiles(org) {
  const dir = join(config.fabric.identityDir, org);
  return { cert: join(dir, 'cert.pem'), key: join(dir, 'key.pem'), tlsCa: join(dir, 'tlsca.crt') };
}

function orgConfig(org) {
  const o = config.fabric.orgs[org];
  if (!o) throw new Error(`Unknown Fabric organization '${org}'`);
  const files = orgFiles(org);
  for (const f of Object.values(files)) {
    if (!existsSync(f)) throw new Error(`Fabric identity file missing for ${o.mspId}: ${f} (run fabric/scripts/ft-export-identities.sh)`);
  }
  return { ...o, files };
}

export function newGateway(org) {
  const o = orgConfig(org);
  const client = new grpc.Client(o.peerEndpoint, grpc.credentials.createSsl(readFileSync(o.files.tlsCa)), {
    // Dial localhost:<port> while verifying the peer's TLS certificate for its real host name.
    'grpc.ssl_target_name_override': o.peerHostAlias,
  });
  const gateway = connect({
    client,
    identity: { mspId: o.mspId, credentials: readFileSync(o.files.cert) },
    signer: signers.newPrivateKeySigner(createPrivateKey(readFileSync(o.files.key))),
    hash: hash.sha256,
    // Deadlines so a down network fails fast instead of hanging a request.
    evaluateOptions: () => ({ deadline: Date.now() + 10_000 }),
    endorseOptions: () => ({ deadline: Date.now() + 15_000 }),
    submitOptions: () => ({ deadline: Date.now() + 15_000 }),
    commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
  });
  return { gateway, client, mspId: o.mspId };
}
