import {labGuard} from './intake-fixture.mjs';
export default {fetch(request,env){
 if(env.PROOF_MODE!=='synthetic-intake-only'||env.EMULATOR_ORIGIN!=='http://127.0.0.1:18085'||new URL(request.url).pathname!=='/intake')return Response.json({code:'LAB_DISABLED'},{status:503});
 return labGuard(JSON.parse(env.SYNTHETIC_JWK)).handle(request);
}};
