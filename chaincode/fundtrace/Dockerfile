# Chaincode-as-a-Service image for the FundTrace Node.js chaincode.
# The peer connects to this container over gRPC (no peer-side docker build — required on Docker 29).
# One container runs per organization (each org executes its own copy of the chaincode).
FROM node:20-alpine

WORKDIR /usr/src/app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY index.js ./
COPY lib ./lib

# Least privilege: no root at run time; the deploy script also runs it read-only with all caps dropped.
USER node
EXPOSE 9999
# CHAINCODE_SERVER_ADDRESS and CHAINCODE_ID are injected at run time (see fabric/scripts/ft-deploy-chaincode.sh).
CMD ["sh", "-c", "exec node_modules/.bin/fabric-chaincode-node server --chaincode-address=$CHAINCODE_SERVER_ADDRESS --chaincode-id=$CHAINCODE_ID"]
