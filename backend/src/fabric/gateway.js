// Low-level Hyperledger Fabric Gateway connection (gRPC + TLS).
// The backend runs on Windows and reaches the peer running in WSL via the forwarded localhost port.
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { createPrivateKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { config } from '../config/env.js';

function requirePaths() {
  const { tlsCertPath, certPath, keyPath } = config.fabric;
  if (!tlsCertPath || !certPath || !keyPath) {
    throw new Error('Fabric identity paths are not configured (FABRIC_TLS_CERT_PATH / FABRIC_CERT_PATH / FABRIC_KEY_PATH)');
  }
}

function newGrpcConnection() {
  const tlsRootCert = readFileSync(config.fabric.tlsCertPath);
  const creds = grpc.credentials.createSsl(tlsRootCert);
  // ssl_target_name_override lets us dial localhost:7051 while the peer's TLS cert is for its host alias.
  return new grpc.Client(config.fabric.peerEndpoint, creds, {
    'grpc.ssl_target_name_override': config.fabric.peerHostAlias,
  });
}

function newIdentity() {
  return { mspId: config.fabric.mspId, credentials: readFileSync(config.fabric.certPath) };
}

function newSigner() {
  return signers.newPrivateKeySigner(createPrivateKey(readFileSync(config.fabric.keyPath)));
}

export function newGateway() {
  requirePaths();
  const client = newGrpcConnection();
  const gateway = connect({
    client,
    identity: newIdentity(),
    signer: newSigner(),
    hash: hash.sha256,
    // Deadlines so a down network fails fast instead of hanging a request.
    evaluateOptions: () => ({ deadline: Date.now() + 10_000 }),
    endorseOptions: () => ({ deadline: Date.now() + 15_000 }),
    submitOptions: () => ({ deadline: Date.now() + 15_000 }),
    commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
  });
  return { gateway, client };
}
