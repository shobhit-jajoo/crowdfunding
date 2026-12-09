// Shared setup for the LIVE Fabric suites: point the backend's Fabric client at the FundTrace
// three-org network. Identities come from backend/.fabric/<org>/ (fabric/scripts/ft-export-identities.sh).
// Run from backend/ on Windows (WSL must stay awake: fabric/scripts/verify-all-live.sh handles that)
// or inside WSL. Requires: ft-network-up.sh + ft-deploy-chaincode.sh.
process.env.FABRIC_ENABLED = 'true';
process.env.FABRIC_CHANNEL = process.env.FABRIC_CHANNEL || 'fundtrace';
process.env.FABRIC_CHAINCODE = process.env.FABRIC_CHAINCODE || 'fundtrace';
