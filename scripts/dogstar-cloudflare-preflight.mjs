/** Run only with a locally authorized read-only token scoped to Cosmaker/outros. */
import {assertCloudflarePreflightEnvironment,inspectDogstarCloudflare} from './lib/dogstar-cloudflare-preflight.mjs';
try{
 assertCloudflarePreflightEnvironment(process.env,process.argv.slice(2));
 const result=await inspectDogstarCloudflare({token:process.env.CLOUDFLARE_API_TOKEN});
 console.log(JSON.stringify(result,null,2));
 process.exitCode=Object.values(result.gates).some(g=>g.status==='BLOCKED')?2:0;
}catch{console.error('Cloudflare preflight blocked: invalid account or missing authorized read token. No changes made.');process.exitCode=2;}
