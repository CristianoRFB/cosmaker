import {defineCloudflareConfig} from './node_modules/@opennextjs/cloudflare/dist/api/config.js';
const config=defineCloudflareConfig();
config.buildCommand='node infrastructure/dogstar-spark/hosting/build-next.mjs';
export default config;
