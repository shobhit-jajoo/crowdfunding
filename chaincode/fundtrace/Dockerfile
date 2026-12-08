# Chaincode-as-a-Service image for the FundTrace Node.js chaincode.
# The peer connects to this container over gRPC (no peer-side docker build — required on Docker 29).
FROM node:20-alpine

WORKDIR /usr/src/app
COPY package.json ./
RUN npm install --omit=dev
COPY . .

EXPOSE 9999
# CHAINCODE_SERVER_ADDRESS and CHAINCODE_ID are injected by the peer/launcher at run time.
# Launch via `npm run` so node_modules/.bin (fabric-chaincode-node) is on PATH and $VARs expand.
CMD ["npm", "run", "start:server"]
