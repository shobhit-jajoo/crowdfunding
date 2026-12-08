// Browser-side Merkle proof verification (WebCrypto) — the donor's device recomputes the root itself,
// so trust doesn't rest on the server's "proof_valid" flag. Same scheme as the backend:
//   leaf = SHA-256(0x00 || leafBytes), node = SHA-256(0x01 || left || right)
const fromHex = (h) => new Uint8Array(h.match(/../g).map((b) => parseInt(b, 16)));
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sha256(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const data = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { data.set(p, o); o += p.length; }
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

export async function verifyMerkleProofInBrowser(leafHex, proof, rootHex) {
  try {
    let node = await sha256(new Uint8Array([0x00]), fromHex(leafHex));
    for (const step of proof) {
      const sib = fromHex(step.hash);
      node = step.side === 'left' ? await sha256(new Uint8Array([0x01]), sib, node) : await sha256(new Uint8Array([0x01]), node, sib);
    }
    return toHex(node) === rootHex;
  } catch {
    return false;
  }
}
