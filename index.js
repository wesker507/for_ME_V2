'use strict';

const http = require('node:http');
const { createHandler } = require('./lib/core');

const port = Number(process.env.PORT || 3000);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  console.error('Invalid PORT');
  process.exitCode = 1;
} else {
  const server = http.createServer(createHandler());
  server.requestTimeout = 15000;
  server.headersTimeout = 16000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`Conan addon running at http://localhost:${port}/manifest.json`);
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
