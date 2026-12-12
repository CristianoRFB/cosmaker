/** Local HTTP callable harness, NOT the Functions Emulator or production runtime. */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
if (process.env.GCLOUD_PROJECT !== 'demo-cosmaker' || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18080') {
  throw Error('Local synthetic laboratory only: demo-cosmaker / 127.0.0.1:18080.');
}
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:19099';
process.env.FIREBASE_STORAGE_EMULATOR_HOST = '127.0.0.1:19199';
process.env.FUNCTIONS_EMULATOR = 'true';
const { AuthEmulator } = require('firebase-tools/lib/emulator/auth');
const authEmulator = new AuthEmulator({projectId:'demo-cosmaker',host:'127.0.0.1',port:19099});
await authEmulator.start();
const express = require('express');
const handlers = require('../functions/lib/index.js');
const app = express();
app.use(express.json());
app.all('/demo-cosmaker/us-central1/:handler', (req,res) => {
  const handler = handlers[req.params.handler];
  if (typeof handler !== 'function' || !handler.__endpoint?.callableTrigger) return res.sendStatus(404);
  return handler(req,res);
});
app.listen(15001,'127.0.0.1',() => console.log('Synthetic Auth and callable HTTP harness ready on loopback. Official Functions Emulator validation remains required.'));
