import {labGuard,labOptions} from './intake-fixture.mjs';
import {labGateway} from './gateway-fixture.mjs';
import {createDogstarIntake} from '../src/dogstar-intake.mjs';
export default {fetch(request,env){
 if(env.PROOF_MODE!=='synthetic-intake-only'||env.EMULATOR_ORIGIN!=='http://127.0.0.1:18085')return Response.json({code:'LAB_DISABLED'},{status:503});
 const path=new URL(request.url).pathname,jwk=JSON.parse(env.SYNTHETIC_JWK);
 if(path.startsWith('/api/'))return labGateway(jwk,env.SYNTHETIC_CERT,{legacyPortalEnabled:request.headers.get('x-lab-legacy-portal')==='1',privateApprovalRequired:request.headers.get('x-lab-private-approval')==='1',loseCommit:request.headers.get('x-lab-lose-commit')==='1',quotaMode:request.headers.get('x-lab-quota')??'',intakeQuotaMode:request.headers.get('x-lab-intake-quota')??'',fileOffset:request.headers.get('x-lab-expire')==='1'?2000:0,shortTtl:request.headers.get('x-lab-short-ttl')==='1'}).fetch(request);
 if(path==='/intake')return labGuard(jwk).handle(request);
 if(path==='/domain')return createDogstarIntake(labOptions(jwk)).handle(request);
 return Response.json({code:'LAB_DISABLED'},{status:503});
}};
