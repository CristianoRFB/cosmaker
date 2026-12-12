/** Full Next pages, real Auth/Firestore emulators, actual Node gateway with synthetic Google
 * signatures only. No production credentials, no mock successful domain responses.
 */
import {spawn,execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {createHash,generateKeyPairSync,randomUUID,sign} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {WARM_SAMPLES,summarizeLabSamples} from './lib/dogstar-lab-metrics.mjs';
import {verifyReplayEvidence} from './lib/dogstar-replay-evidence.mjs';
import {commercialCompletion} from './lib/dogstar-replay-completion.mjs';
const tenant='synthetic-dogstar-full-pages',other='synthetic-other-full-pages',root='ateliers/'+tenant,port=3101,origin='http://127.0.0.1:'+port;
const env={...process.env,GCLOUD_PROJECT:'demo-cosmaker',GOOGLE_CLOUD_PROJECT:'demo-cosmaker',FIREBASE_ADMIN_PROJECT_ID:'demo-cosmaker',NEXT_PUBLIC_FIREBASE_API_KEY:'demo-api-key',NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:'demo-cosmaker.firebaseapp.com',NEXT_PUBLIC_FIREBASE_PROJECT_ID:'demo-cosmaker',NEXT_PUBLIC_FIREBASE_APP_ID:'1:000000000000:web:cosmaker-demo',NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET:'demo-cosmaker.appspot.com',NEXT_PUBLIC_USE_FIREBASE_EMULATORS:'true',NEXT_PUBLIC_FIREBASE_EMULATOR_HOST:'127.0.0.1',NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT:'19099',NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT:'18080',NEXT_PUBLIC_FIREBASE_FUNCTIONS_EMULATOR_PORT:'15001',NEXT_PUBLIC_DOGSTAR_STOREFRONT:'true',NEXT_PUBLIC_DOGSTAR_PRIVATE_INTAKE:'true',NEXT_PUBLIC_DOGSTAR_WORKFLOW:'true',NEXT_PUBLIC_DOGSTAR_ORDER_PANEL:'true',NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID:tenant,NEXT_PUBLIC_COSMAKER_LEGACY_PORTAL_GATEWAY:'true',NEXT_TELEMETRY_DISABLED:'1',METADATA_SERVER_DETECTION:'none'};
if(process.env.FIREBASE_ADMIN_PROJECT_ID&&process.env.FIREBASE_ADMIN_PROJECT_ID!=='demo-cosmaker')throw Error('Synthetic QA only');
const replayArg=process.argv.find(arg=>arg.startsWith('--replay='));
const replayIndex=replayArg?Number(replayArg.slice(9)):null;
assert.ok(replayIndex===null||[1,2,3].includes(replayIndex),'Invalid synthetic replay index');
if(!process.argv.includes('--inside')){
 const triple=process.env.GITHUB_ACTIONS==='true'||process.argv.includes('--replays=3');
 const reports=[],nonces=[];
 execFileSync(process.execPath,['scripts/prepare-dogstar-qa.mjs'],{env,stdio:'inherit'});
 if(triple)execFileSync(process.execPath,['--test','scripts/tests/dogstar-replay-evidence.test.mjs','scripts/tests/dogstar-replay-completion.test.mjs'],{stdio:'inherit'});
 for(let i=1;i<=(triple?3:1);i++){
  const nonce=randomUUID(),index=triple?i:null;
  const command='node scripts/test-dogstar-private-pages.mjs --inside'+(index?' --replay='+index:'');
  const child=spawn(process.execPath,['node_modules/firebase-tools/lib/bin/firebase.js','emulators:exec','--config','firebase.commercial-test.json','--project','demo-cosmaker','--only','auth,firestore,functions,pubsub',command],{env:{...env,DOGSTAR_QA_REPLAY_NONCE:nonce},stdio:'inherit'});
  const code=await new Promise((r,j)=>{child.once('error',j);child.once('exit',c=>r(c??1));});
  if(code!==0){process.exitCode=code;break;}
  if(triple){
   nonces.push(nonce);
   reports.push(JSON.parse(await readFile(resolve('.local/dogstar-private-qa','replay-'+index,'report.json'),'utf8')));
  }
 }
 if(triple&&!process.exitCode)console.log('PRIVATE_NEXT_INDEPENDENT_REPLAYS_PASS '+JSON.stringify(verifyReplayEvidence(reports,nonces)));
}else{
 assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18080');assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:19099');
 const require=createRequire(import.meta.url),requireAdmin=createRequire(resolve('functions/package.json'));
 const {initializeApp,deleteApp}=requireAdmin('firebase-admin/app'),{getFirestore}=requireAdmin('firebase-admin/firestore'),{getAuth}=requireAdmin('firebase-admin/auth');
 const {build}=require('esbuild');
 const app=initializeApp({projectId:'demo-cosmaker'},'private-page-qa'),db=getFirestore(app),auth=getAuth(app);
 const temp=await mkdtemp(join(tmpdir(),'dogstar-private-qa-')),out=resolve('.local/dogstar-private-qa',replayIndex?'replay-'+replayIndex:'.');await mkdir(out,{recursive:true});
 const report={environment:'NEXT_DEV_CHROMIUM_AUTH_FIRESTORE_EMULATORS_NODE_GATEWAY',appCheck:'SYNTHETIC_SIGNED_FIXTURE',provider:'NOT_PRODUCTION',pages:[],calls:[],errors:[],outstanding:['Visual screenshots not independently inspected','RTDB uploads tested in separate Spark suite','Placeholder-only pages not accepted']};
 let proxy,server,browser,labFirestoreRpcs=0;
 const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048}),jwk=publicKey.export({format:'jwk'}),epoch=1800000000;
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const jwt=claims=>{const p=enc({alg:'RS256',typ:'JWT',kid:'synthetic-intake'})+'.'+enc(claims);return p+'.'+sign('RSA-SHA256',Buffer.from(p),privateKey).toString('base64url');};
 const appToken=jwt({iss:'https://firebaseappcheck.googleapis.com/123456789012',aud:['projects/123456789012'],sub:'1:123456789012:web:1234567890abcdef',iat:epoch-10,exp:epoch+300});
 const identities={
  'synthetic-owner':{email:'other@example.invalid',accountType:'atelier_member',atelierId:tenant,role:'owner'},
  'synthetic-client':{email:'test@example.invalid',accountType:'client',role:'client'},
  'synthetic-assistant':{email:'assistant@example.invalid',accountType:'atelier_member',atelierId:tenant,role:'assistant'},
  'synthetic-outsider':{email:'outsider@example.invalid',accountType:'atelier_member',atelierId:other,role:'owner'},
 };
 // The existing Google lookup fixture reports other@example.invalid for non-client UIDs.
 // Outsider only exercises management identity (not quote-client email authority).
 const tokenFor=(uid,expired=false)=>jwt({iss:'https://securetoken.google.com/cosmaker-7c53c',aud:'cosmaker-7c53c',sub:uid,iat:expired?epoch-120:epoch-10,auth_time:expired?epoch-180:epoch-60,exp:expired?epoch-1:epoch+300,email:identities[uid].email,email_verified:true,firebase:{sign_in_provider:'password'}});
 const password=randomUUID()+'Qa!123';
 try{
  await writeFile(join(temp,'key.pem'),privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
  execFileSync('openssl',['req','-new','-x509','-key',join(temp,'key.pem'),'-subj','/CN=synthetic-private-page-qa','-days','1','-out',join(temp,'cert.pem')],{stdio:'ignore'});
  const cert=await readFile(join(temp,'cert.pem'),'utf8');
  const built=await build({entryPoints:['infrastructure/dogstar-spark/test/gateway-fixture.mjs'],bundle:true,write:false,format:'esm',platform:'node'});
  const {labGateway}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
  // The lab adapter deliberately permits only 18085. Forward that fixed loopback
  // endpoint to this job's real Firestore emulator, never any external destination.
  proxy=createServer(async(req,res)=>{
   try{
    if(req.method!=='POST'||req.headers.authorization!=='Bearer owner'||!req.url?.startsWith('/v1/projects/demo-cosmaker/databases/(default)/documents')){res.writeHead(403).end();return;}
    const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>1024*1024){res.writeHead(413).end();return;}chunks.push(chunk);}
    labFirestoreRpcs++;
    const target=await fetch('http://127.0.0.1:18080'+req.url,{method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:Buffer.concat(chunks),redirect:'error'});
    res.writeHead(target.status,{'content-type':'application/json'}).end(Buffer.from(await target.arrayBuffer()));
   }catch{if(!res.headersSent)res.writeHead(503);res.end();}
  });
  await new Promise((r,j)=>{proxy.once('error',j);proxy.listen(18085,'127.0.0.1',r);});
  let gateway=labGateway(jwk,cert,{legacyPortalEnabled:true,clock:()=>epoch*1000});
  const call=async(op,data,uid,targetGateway=gateway)=>{
   const response=await targetGateway.fetch(new Request('http://localhost/api/callable/'+op,{method:'POST',headers:{'content-type':'application/json','X-Firebase-AppCheck':appToken,...(uid?{authorization:'Bearer '+tokenFor(uid)}:{})},body:JSON.stringify({data})}));
   const result=await response.json();assert.equal(response.status,200,op+' '+JSON.stringify(result));return result.result;
  };
  for(const [uid,identity] of Object.entries(identities))await auth.createUser({uid,email:identity.email,emailVerified:true,password});
  const batch=db.batch();
  batch.create(db.doc(root),{active:true,ownerId:'synthetic-owner',name:'Synthetic Dogstar'});
  batch.create(db.doc('ateliers/'+other),{active:true,ownerId:'synthetic-outsider',name:'Synthetic other'});
  batch.create(db.doc('publicAteliers/'+tenant),{slug:'dogstar-cap',published:true,quoteRequestsEnabled:true,businessType:'caps',name:'Synthetic Dogstar'});
  batch.create(db.doc('publicAtelierSlugs/dogstar-cap'),{slug:'dogstar-cap',atelierId:tenant});
  batch.create(db.doc('publicAteliers/'+other),{slug:'synthetic-other',published:true,quoteRequestsEnabled:true,businessType:'cosmaker'});
  batch.create(db.doc('dogstarPrivatePortalCutover/active'),{enabled:true,atelierId:tenant});
  for(const [uid,identity] of Object.entries(identities)){
   batch.create(db.doc('users/'+uid),{...identity,id:uid,name:uid,active:true,permissions:[]});
   if(identity.atelierId)batch.create(db.doc('ateliers/'+identity.atelierId+'/members/'+uid),{active:true,role:identity.role,permissions:[]});
  }
  await batch.commit();

  const orphanId=randomUUID();
  await db.doc(root+'/privateFileManifests/'+orphanId).create({kind:'reference',status:'pending',parent:'missing-parent',file:orphanId,createdAt:new Date('2020-01-01T00:00:00Z')});
  // Clean only generated Next cache before second isolated dev server.
  await rm(resolve('.next'),{recursive:true,force:true});
  const startNext=async()=>{
   server=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port',String(port)],{env:{...env,NEXT_PUBLIC_DOGSTAR_QA_APP_CHECK_TOKEN:appToken},stdio:'inherit',detached:process.platform!=='win32'});
   let ready=false;const deadline=Date.now()+120000;
   while(Date.now()<deadline&&server.exitCode===null){try{if((await fetch(origin+'/login',{signal:AbortSignal.timeout(10000)})).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,500));}
   assert.equal(ready,true,'Next server not ready');
  };
  const stopNext=async()=>{
   if(!server||server.exitCode!==null||server.signalCode!==null)return;
   const child=server;
   await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{try{if(process.platform!=='win32')process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}catch{}reject(Error('Next shutdown timeout'));},15000);
    child.once('exit',()=>{clearTimeout(timeout);resolve();});
    try{if(process.platform!=='win32')process.kill(-child.pid,'SIGTERM');else child.kill('SIGTERM');}catch(e){clearTimeout(timeout);reject(e);}
   });
   server=undefined;
  };
  await startNext();
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  // Start the same order in the approved public Studio, not a direct seeded briefing.
  // Playwright's serviceWorkers:block init script reads navigator.serviceWorker
  // in every frame, including the opaque-origin storefront sandbox. Keep the
  // sandbox and fail on any worker registration instead of injecting that script.
  const publicContext=await browser.newContext({viewport:{width:390,height:900}});
  publicContext.on('serviceworker',()=>report.errors.push('Unexpected public QA service worker registration'));
  const publicPage=await publicContext.newPage();
  let submitted=0;
  await publicContext.route('**/api/callable/**',async route=>{
   const req=route.request(),url=new URL(req.url()),op=url.pathname.split('/').at(-1);
   if(url.origin!==origin||req.method()!=='POST'||!['resolvePublicTenant','createPublicQuoteRequest'].includes(op)){await route.abort();return;}
   const headers={'content-type':'application/json'};
   const attestation=req.headers()['x-firebase-appcheck'];
   if(attestation)headers['X-Firebase-AppCheck']=attestation;
   if(op==='createPublicQuoteRequest'){
    assert.equal(attestation,appToken,'SDK must supply the synthetic signed App Check token');
    submitted++;
   }
   const response=await gateway.fetch(new Request('http://localhost'+url.pathname,{method:'POST',headers,body:req.postData()}));
   await route.fulfill({status:response.status,contentType:'application/json',headers:{'cache-control':'no-store'},body:await response.text()});
  });
  publicPage.on('pageerror',e=>report.errors.push(String(e.message).slice(0,300)));
  await publicPage.goto(origin+'/dogstar-cap');
  const studio=publicPage.frameLocator('iframe[title="Vitrine e personalizador Dogstar Cap"]');
  await studio.getByRole('button',{name:'Produção — acesso da equipe'}).waitFor({timeout:45000});
  await studio.locator('[data-action="custom"]:visible').first().click();
  await studio.getByRole('button',{name:'Selecionar Jeans',exact:true}).click();
  await studio.locator('#note').fill('Synthetic browser embroidery');
  await studio.getByRole('button',{name:'Continuar para o briefing'}).click();
  await publicPage.getByRole('heading',{name:'Finalize sua solicitação'}).waitFor({timeout:45000});
  const selectedModel=await publicPage.locator('#model').inputValue();
  assert.ok(['Épica','Lendária','Ultimate'].includes(selectedModel));
  assert.equal(await publicPage.locator('#capColor').inputValue(),'Jeans');
  for(const label of ['Modelo ou referência','Cor do boné','Arte ou personalização da frente','Quantidade','Data desejada','Urgência','Seu nome','Seu e-mail']){
   assert.equal(await publicPage.getByLabel(label,{exact:true}).count(),1,'Missing unique accessible briefing label: '+label);
  }
  await publicPage.locator('#frontArtwork').focus();
  await publicPage.keyboard.press('Tab');
  assert.equal(await publicPage.locator('#backArtwork').evaluate(el=>el===document.activeElement),true);
  assert.equal(await publicPage.locator('#backArtwork').evaluate(el=>el.matches(':focus-visible')&&getComputedStyle(el).boxShadow!=='none'),true);
  console.log('DOGSTAR_LINKED_BRIEFING_A11Y_PASS '+JSON.stringify({labels:8,keyboardTab:true,visibleFocus:true,scope:'BRIEFING_ONLY'}));
  await publicPage.locator('#quantity').fill('2');
  await publicPage.locator('#name').fill('Synthetic private customer');
  await publicPage.locator('#email').fill('invalid-email');
  await publicPage.locator('#desiredDeliveryDate').fill('2027-12-15');
  await publicPage.getByRole('button',{name:'Enviar solicitação de orçamento'}).click();
  await publicPage.locator('#email-error').waitFor({timeout:10000});
  await publicPage.waitForFunction(()=>document.activeElement?.id==='email');
  assert.equal(await publicPage.locator('#email').getAttribute('aria-invalid'),'true');
  assert.equal(await publicPage.locator('#email').getAttribute('aria-describedby'),'email-error');
  assert.equal(submitted,0,'Invalid form must not call intake');
  await publicPage.locator('#email').fill('test@example.invalid');
  console.log('DOGSTAR_BRIEFING_VALIDATION_A11Y_PASS');
  const receipt=publicPage.waitForResponse(r=>r.url()===origin+'/api/callable/createPublicQuoteRequest'&&r.status()===200,{timeout:45000});
  await publicPage.getByRole('button',{name:'Enviar solicitação de orçamento'}).click();
  const requestId=(await (await receipt).json()).result.requestId;
  await publicPage.waitForURL(url=>url.pathname==='/dogstar-cap/orcamento/sucesso'&&url.searchParams.get('protocolo')===requestId,{timeout:45000});
  await publicPage.getByText('Solicitação registrada',{exact:true}).waitFor({timeout:45000});
  const savedBrief=(await db.doc(root+'/quoteRequests/'+requestId).get()).data();
  assert.equal(savedBrief.email,'test@example.invalid');
  assert.equal(savedBrief.capCustomization.model,selectedModel);
  assert.equal(savedBrief.capCustomization.capColor,'Jeans');
  assert.equal(savedBrief.capCustomization.quantity,2);
  assert.equal(savedBrief.capCustomization.frontArtwork,'Synthetic browser embroidery');
  assert.equal((await db.collection(root+'/quoteRequests').get()).size,1);
  assert.equal((await db.doc('ateliers/'+other+'/quoteRequests/'+requestId).get()).exists,false);
  assert.equal(submitted,1);
  report.publicIntake={requestId,source:'STUDIO_BROWSER_GATEWAY',persisted:true,appCheck:'SYNTHETIC_SIGNED_SDK',status:'PASS'};
  assert.equal(publicContext.serviceWorkers().length,0,'Unexpected public QA service worker');
  await publicContext.close();
  let loseMessageReply=false, lostMessageId=null, loseDeliveryReply=false,losePublishReply=false,expireNextClientRead=false;
  const createPage=async(uid,width)=>{
   const ctx=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
   await ctx.route('**/api/callable/**',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==origin||request.method()!=='POST'){await route.abort();return;}
    const operation=url.pathname.split('/').at(-1),bearer=request.headers().authorization?.match(/^Bearer (.+)$/)?.[1];
    try{
     assert.ok(bearer);const verified=await auth.verifyIdToken(bearer,true),live=await auth.getUser(verified.uid);
     assert.equal(verified.uid,uid);assert.equal(live.email,identities[uid].email);assert.equal(live.emailVerified,true);assert.equal(live.disabled,false);
     const expired=expireNextClientRead&&uid==='synthetic-client'&&operation==='getClientOrderRecord';
     if(expired)expireNextClientRead=false;
     const response=await gateway.fetch(new Request('http://localhost'+url.pathname,{method:'POST',headers:{'content-type':'application/json','X-Firebase-AppCheck':appToken,authorization:'Bearer '+tokenFor(uid,expired)},body:request.postData()}));
     report.calls.push({operation,role:identities[uid].accountType,status:response.status});
     if(loseMessageReply&&uid==='synthetic-client'&&operation==='sendClientOrderMessage'&&response.status===200){
      loseMessageReply=false;lostMessageId=JSON.parse(request.postData()).data.messageId;
      await response.text();await route.abort('failed');return;
     }
     if(losePublishReply&&uid==='synthetic-owner'&&operation==='publishQuote'&&response.status===200){
      losePublishReply=false;await response.text();await route.abort('failed');return;
     }
     if(loseDeliveryReply&&uid==='synthetic-owner'&&operation==='transitionOrderLifecycle'&&response.status===200&&JSON.parse(request.postData()).data.action==='confirm_delivery'){
      loseDeliveryReply=false;await response.text();await route.abort('failed');return;
     }
     await route.fulfill({status:response.status,contentType:'application/json',headers:{'cache-control':'no-store'},body:await response.text()});
    }catch{report.errors.push('Bridge denied '+operation);await route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:{status:'UNAUTHENTICATED',message:'Synthetic bridge authentication denied'}})});}
   });
   const page=await ctx.newPage();page.on('pageerror',e=>report.errors.push(String(e.message).slice(0,300)));
   await page.goto(origin+'/login');await page.locator('#email').fill(identities[uid].email);await page.locator('#password').fill(password);await page.getByRole('button',{name:'Entrar',exact:true}).click();
   await page.waitForURL(url=>url.pathname===(identities[uid].accountType==='client'?'/cliente':'/atelier'),{timeout:45000});
   return page;
  };
  const capturePrivateResponsive=async(page,label)=>{
   for(const width of [320,360,390,768,1024,1440,1920]){
    await page.setViewportSize({width,height:900});
    await page.evaluate(async()=>{await document.fonts.ready;});
    const geometry=await page.locator('html').evaluate(el=>({width:innerWidth,scrollWidth:el.scrollWidth}));
    assert.ok(geometry.scrollWidth<=geometry.width+1,label+' overflow at '+width);
    const viewport=await page.screenshot({path:join(out,label+'-'+width+'-viewport.png'),animations:'disabled'});
    const full=await page.screenshot({path:join(out,label+'-'+width+'-full.png'),fullPage:true,animations:'disabled'});
    console.log('DOGSTAR_RESPONSIVE_CAPTURE '+JSON.stringify({label,width,height:900,pageGeometry:geometry,frameGeometry:null,viewportSha256:createHash('sha256').update(viewport).digest('hex'),fullSha256:createHash('sha256').update(full).digest('hex'),pixelReview:'NOT_RUN'}));
   }
   await page.setViewportSize({width:1440,height:900});
  };
  const visit=async(page,path,operation,locator,label)=>{
   const reply=operation?page.waitForResponse(r=>r.url()===origin+'/api/callable/'+operation,{timeout:45000}):null;
   await page.goto(origin+path);if(reply){const response=await reply;assert.equal(response.status(),200,label+' gateway '+operation+' returned '+response.status());}try{await locator(page).first().waitFor({timeout:45000});}catch(error){console.error('PRIVATE_PAGE_LOCATOR_FAILURE '+JSON.stringify({label,operation,privateReadError:await page.getByText('Não foi possível abrir este pedido. Verifique sua conexão e seu acesso.',{exact:true}).count()>0,hasAlert:await page.getByRole('alert').count()>0}));throw error;}
   for(const width of [390,1440]){
    await page.setViewportSize({width,height:900});
    assert.ok(await page.locator('html').evaluate(e=>e.scrollWidth<=innerWidth+1),label+' overflow at '+width);
    await page.screenshot({path:join(out,label+'-'+width+'.png'),fullPage:true});
   }
   report.pages.push({label,operation,viewports:[390,1440],status:'PASS'});
  };
  const team=await createPage('synthetic-owner',1440),client=await createPage('synthetic-client',390),foreign=await createPage('synthetic-outsider',390);
  await visit(client,'/cliente/solicitacoes','listClientBriefings',p=>p.getByText(requestId,{exact:true}),'client-intake-before-quote');
  await client.getByText('Nova',{exact:true}).waitFor({timeout:45000});
  assert.equal(await client.getByText('Synthetic browser embroidery',{exact:true}).count(),0);
  await visit(team,'/atelier/dogstar','listManagementBriefings',p=>p.getByRole('heading',{name:'Recebido',exact:true}),'management-dogstar-board');
  await team.getByRole('button',{name:'03 · Gestão',exact:true}).click();
  await team.getByText('Consultas paginadas de solicitações e pedidos.',{exact:false}).waitFor({timeout:45000});
  await team.getByRole('button',{name:'02 · Produção',exact:true}).click();
  await visit(team,'/atelier/solicitacoes','listManagementBriefings',p=>p.locator('a[href="/atelier/solicitacoes/'+requestId+'"]'),'management-briefings');
  await visit(team,'/atelier/solicitacoes/'+requestId,'getManagementBriefingRecord',p=>p.getByText('Synthetic browser embroidery',{exact:false}),'management-briefing-detail');
  const briefingUrl=origin+'/api/callable/getManagementBriefingRecord',briefingDisconnect=route=>route.abort('failed');
  await team.route(briefingUrl,briefingDisconnect);await team.reload();
  await team.getByText('Não foi possível abrir esta solicitação. Verifique sua conexão e seu acesso.',{exact:true}).waitFor({timeout:45000});
  assert.equal(await team.getByText('Synthetic browser embroidery',{exact:false}).count(),0);
  await team.unroute(briefingUrl,briefingDisconnect);
  const briefingRetry=team.waitForResponse(r=>r.url()===briefingUrl&&r.status()===200,{timeout:45000});
  await team.getByRole('button',{name:'Tentar consultar novamente'}).click();await briefingRetry;
  await team.getByText('Synthetic browser embroidery',{exact:false}).waitFor({timeout:45000});
  await visit(team,'/atelier/orcamentos/novo?solicitacaoId='+requestId,'getManagementBriefingRecord',p=>p.getByLabel('Descrição do item 1'),'management-new-quote');
  await team.getByLabel('Descrição do item 1').fill('Synthetic cap browser item');
  await team.getByLabel('Quantidade do item 1').fill('2');await team.getByLabel('Preço unitário do item 1').fill('100');
  await team.getByLabel('Entrada (%)').fill('0');await team.getByLabel('Válido até').fill('2028-01-01');
  const draft=team.waitForResponse(r=>r.url()===origin+'/api/callable/createQuoteDraft'&&r.status()===200);
  await team.getByRole('button',{name:'Salvar rascunho'}).click();const quoteId=(await (await draft).json()).result.quoteId;
  await team.waitForURL('**/atelier/orcamentos/'+quoteId);assert.equal((await db.doc(root+'/quotes/'+quoteId).get()).data().status,'draft');
  await visit(team,'/atelier/orcamentos','listManagementQuotes',p=>p.locator('a[href="/atelier/orcamentos/'+quoteId+'"]'),'management-quotes');
  await visit(team,'/atelier/orcamentos/'+quoteId,'getManagementQuoteRecord',p=>p.getByText('Synthetic cap browser item',{exact:true}),'management-quote-detail');
  await team.goto(origin+'/logout');await team.waitForURL('**/login',{timeout:45000});
  await team.evaluate(()=>{localStorage.clear();sessionStorage.clear();});
  await team.locator('#email').fill(identities['synthetic-owner'].email);await team.locator('#password').fill(password);
  await team.getByRole('button',{name:'Entrar',exact:true}).click();await team.waitForURL('**/atelier',{timeout:45000});
  await visit(team,'/atelier/orcamentos/'+quoteId,'getManagementQuoteRecord',p=>p.getByText('Synthetic cap browser item',{exact:true}),'management-quote-after-relogin');
  assert.equal((await db.doc(root+'/quotes/'+quoteId).get()).data().status,'draft');
  await team.getByRole('button',{name:'Disponibilizar ao cliente'}).click();
  const priorPublishCalls=report.calls.filter(c=>c.operation==='publishQuote').length;
  losePublishReply=true;
  await team.getByRole('button',{name:'Disponibilizar',exact:true}).click();
  await team.getByText('Disponibilização não confirmada. Confira o estado registrado antes de repetir.',{exact:true}).waitFor({timeout:45000});
  assert.equal(losePublishReply,false);
  assert.equal((await db.doc(root+'/quotes/'+quoteId).get()).data().status,'sent');
  assert.equal(await team.getByRole('button',{name:'Disponibilizar ao cliente',exact:true}).isDisabled(),true);
  const publishReadback=team.waitForResponse(r=>r.url()===origin+'/api/callable/getManagementQuoteRecord'&&r.status()===200,{timeout:45000});
  await team.getByRole('button',{name:'Conferir estado registrado',exact:true}).click();await publishReadback;
  await team.getByRole('heading',{name:'Aguardando resposta',exact:true}).waitFor({timeout:45000});
  assert.equal(await team.getByRole('button',{name:'Disponibilizar ao cliente',exact:true}).count(),0);
  assert.equal(report.calls.filter(c=>c.operation==='publishQuote').length,priorPublishCalls+1);
  await visit(client,'/cliente/orcamentos?atelierId='+tenant,'listClientQuotes',p=>p.locator('a[href="/cliente/orcamentos/'+quoteId+'?atelierId='+tenant+'"]'),'client-quotes');
  const quoteLink=client.locator('a[href="/cliente/orcamentos/'+quoteId+'?atelierId='+tenant+'"]');
  const sharedQuotes=client.waitForResponse(r=>r.url()===origin+'/api/callable/listLegacyClientQuotes'&&r.status()===200,{timeout:45000});
  await client.evaluate(()=>window.history.pushState(null,'','/cliente/orcamentos'));await sharedQuotes;
  await client.getByText('Nenhum orçamento disponível',{exact:true}).waitFor({timeout:45000});
  assert.equal(await quoteLink.count(),0);
  const privateQuotes=client.waitForResponse(r=>r.url()===origin+'/api/callable/listClientQuotes'&&r.status()===200,{timeout:45000});
  await client.evaluate(t=>window.history.pushState(null,'','/cliente/orcamentos?atelierId='+t),tenant);await privateQuotes;
  await quoteLink.waitFor({timeout:45000});
  await visit(client,'/cliente/orcamentos/'+quoteId+'?atelierId='+tenant,'getClientQuoteRecord',p=>p.getByText('Synthetic cap browser item',{exact:true}),'client-quote-detail');
  await client.getByRole('heading',{name:'Proposta Dogstar Cap'}).waitFor({timeout:45000});
  const quoteUrl=origin+'/api/callable/getClientQuoteRecord';
  const quoteDisconnect=route=>route.abort('failed');
  await client.route(quoteUrl,quoteDisconnect);
  await client.reload();
  await client.getByText('Não foi possível abrir este orçamento. Verifique sua conexão e seu acesso.',{exact:true}).waitFor({timeout:45000});
  assert.equal(await client.getByText('Synthetic cap browser item',{exact:true}).count(),0);
  await client.unroute(quoteUrl,quoteDisconnect);
  const quoteRetry=client.waitForResponse(r=>r.url()===quoteUrl&&r.status()===200,{timeout:45000});
  await client.getByRole('button',{name:'Tentar consultar novamente'}).click();await quoteRetry;
  await client.getByText('Synthetic cap browser item',{exact:true}).waitFor({timeout:45000});
  await client.getByRole('button',{name:'Aprovar proposta'}).click();const approval=client.waitForResponse(r=>r.url()===origin+'/api/callable/respondToQuote'&&r.status()===200);
  await client.getByRole('button',{name:'Aprovar orçamento',exact:true}).click();await approval;
  assert.equal((await db.doc(root+'/quotes/'+quoteId).get()).data().status,'approved');assert.equal((await db.doc(root+'/orders/'+quoteId).get()).data().quoteId,quoteId);
  await client.getByRole('link',{name:'Consultar pedido'}).waitFor({timeout:45000});
  assert.equal(await client.getByRole('link',{name:'Consultar pedido'}).getAttribute('href'),'/cliente/pedidos/'+quoteId+'?atelierId='+tenant);
  await visit(client,'/cliente/solicitacoes','listClientBriefings',p=>p.getByText('Aprovada',{exact:true}),'client-intake-after-approval');
  await visit(client,'/cliente/pedidos?atelierId='+tenant,'listClientOrders',p=>p.locator('a[href="/cliente/pedidos/'+quoteId+'?atelierId='+tenant+'"]'),'client-orders');
  const privateOrderLink=client.locator('a[href="/cliente/pedidos/'+quoteId+'?atelierId='+tenant+'"]');
  const sharedOrders=client.waitForResponse(r=>r.url()===origin+'/api/callable/listLegacyClientOrders'&&r.status()===200,{timeout:45000});
  await client.evaluate(()=>window.history.pushState(null,'','/cliente/pedidos'));await sharedOrders;
  await client.getByText('Nenhum pedido encontrado',{exact:true}).waitFor({timeout:45000});
  assert.equal(await privateOrderLink.count(),0);
  const privateOrders=client.waitForResponse(r=>r.url()===origin+'/api/callable/listClientOrders'&&r.status()===200,{timeout:45000});
  await client.evaluate(t=>window.history.pushState(null,'','/cliente/pedidos?atelierId='+t),tenant);await privateOrders;
  await privateOrderLink.waitFor({timeout:45000});
  await visit(client,'/cliente/pedidos/'+quoteId+'?atelierId='+tenant,'getClientOrderRecord',p=>p.getByRole('heading',{name:selectedModel,exact:true}),'client-order-detail');
  await capturePrivateResponsive(client,'client-order-detail-responsive');
  // AVT-12 local inert canary: no network, credentials or external effects.
  const storedMessageFixture='<img data-dogstar-qa-xss="1" src="data:," onerror="document.documentElement.dataset.dogstarQaXss=1"> Synthetic full page message';
  const assertInertMessage=async page=>{
   await page.getByText(storedMessageFixture,{exact:true}).waitFor({timeout:45000});
   assert.equal(await page.locator('[data-dogstar-qa-xss]').count(),0);
   assert.equal(await page.locator('html').getAttribute('data-dogstar-qa-xss'),null);
   const message=page.getByText(storedMessageFixture,{exact:true});
   assert.equal(await message.evaluate(el=>el.textContent===el.innerText&&el.scrollWidth<=el.clientWidth+1),true,'Stored message must remain literal and wrap without clipping');
   assert.equal(await page.locator('html').evaluate(el=>el.scrollWidth<=innerWidth+1),true,'Stored message page overflow');
  };
  await client.getByLabel('Mensagem',{exact:true}).fill(storedMessageFixture);const sent=client.waitForResponse(r=>r.url()===origin+'/api/callable/sendClientOrderMessage'&&r.status()===200);
  await client.getByRole('button',{name:'Enviar mensagem',exact:true}).click();await sent;
  await client.getByText(storedMessageFixture,{exact:true}).waitFor({timeout:45000});
  await assertInertMessage(client);
  const conversation=root+'/conversations/'+quoteId;
  const persistedMessage=await db.collection(conversation+'/messages').where('text','==',storedMessageFixture).get();
  assert.equal(persistedMessage.size,1);
  const budgetPath=root+'/conversationLimits/tenant';
  const priorBudget=(await db.doc(budgetPath).get()).data();
  const priorCount=(await db.doc(conversation).get()).data().messageCount;
  loseMessageReply=true;
  await client.getByLabel('Mensagem',{exact:true}).fill('Synthetic committed reply lost');
  await client.getByRole('button',{name:'Enviar mensagem',exact:true}).click();
  await client.getByText('Envio não confirmado. Tente novamente com a mesma mensagem.',{exact:true}).waitFor({timeout:45000});
  assert.ok(lostMessageId);
  assert.equal((await db.doc(conversation+'/messages/'+lostMessageId).get()).data().text,'Synthetic committed reply lost');
  assert.equal((await db.doc(conversation).get()).data().messageCount,priorCount+1);
  const reserved=(await db.doc(budgetPath).get()).data();assert.equal(reserved.daily,priorBudget.daily+1);
  assert.equal(await client.getByLabel('Mensagem',{exact:true}).getAttribute('readonly'),'');
  const messageReplay=client.waitForResponse(r=>r.url()===origin+'/api/callable/sendClientOrderMessage'&&r.status()===200,{timeout:45000});
  await client.getByRole('button',{name:'Repetir envio'}).click();
  const replayResponse=await messageReplay;
  assert.equal(JSON.parse(replayResponse.request().postData()).data.messageId,lostMessageId);
  await client.getByText('Synthetic committed reply lost',{exact:true}).waitFor({timeout:45000});
  assert.equal(await client.getByText('Synthetic committed reply lost',{exact:true}).count(),1);
  assert.equal((await db.doc(conversation).get()).data().messageCount,priorCount+1);
  assert.deepEqual((await db.doc(budgetPath).get()).data(),reserved);
  const reloaded=client.waitForResponse(r=>r.url()===origin+'/api/callable/getClientOrderRecord'&&r.status()===200,{timeout:45000});
  await client.reload();await reloaded;
  await client.getByRole('heading',{name:selectedModel,exact:true}).waitFor({timeout:45000});
  await client.getByText(storedMessageFixture,{exact:true}).waitFor({timeout:45000});
  const fresh=await createPage('synthetic-client',390);
  await visit(fresh,'/cliente/pedidos/'+quoteId+'?atelierId='+tenant,'getClientOrderRecord',p=>p.getByText(storedMessageFixture,{exact:true}),'client-order-fresh-session');
  assert.equal((await db.doc(root+'/orders/'+quoteId).get()).data().quoteId,quoteId);
  await assertInertMessage(fresh);
  await fresh.context().close();
  // Inject transport failure at browser boundary; the recovery must hit the real gateway.
  const recordUrl=origin+'/api/callable/getClientOrderRecord';
  const disconnect=route=>route.abort('failed');
  await client.route(recordUrl,disconnect);
  await client.reload();
  await client.getByText('Não foi possível abrir este pedido. Verifique sua conexão e seu acesso.',{exact:true}).waitFor({timeout:45000});
  assert.equal(await client.getByRole('heading',{name:selectedModel,exact:true}).count(),0);
  assert.equal(await client.getByText(storedMessageFixture,{exact:true}).count(),0);
  await client.unroute(recordUrl,disconnect);
  const recovered=client.waitForResponse(r=>r.url()===recordUrl&&r.status()===200,{timeout:45000});
  await client.getByRole('button',{name:'Tentar consultar novamente'}).click();await recovered;
  await client.getByRole('heading',{name:selectedModel,exact:true}).waitFor({timeout:45000});
  await client.getByText(storedMessageFixture,{exact:true}).waitFor({timeout:45000});
  const missing=client.waitForResponse(r=>r.url()===recordUrl&&[403,404].includes(r.status()),{timeout:45000});
  await client.goto(origin+'/cliente/pedidos/'+randomUUID()+'?atelierId='+tenant);await missing;
  await client.getByRole('button',{name:'Tentar consultar novamente'}).waitFor({timeout:45000});
  assert.equal(await client.getByRole('heading',{name:selectedModel,exact:true}).count(),0);
  assert.equal(await client.getByText(storedMessageFixture,{exact:true}).count(),0);
  await client.getByRole('link',{name:'Voltar para pedidos',exact:true}).click();
  await client.locator('a[href="/cliente/pedidos/'+quoteId+'?atelierId='+tenant+'"]').waitFor({timeout:45000});
  await visit(team,'/atelier/pedidos','listManagementOrders',p=>p.locator('a[href="/atelier/pedidos/'+quoteId+'"]'),'management-orders');
  await visit(team,'/atelier/pedidos/'+quoteId,'getManagementOrderRecord',p=>p.getByRole('heading',{name:selectedModel,exact:true}),'management-order-detail');
  await capturePrivateResponsive(team,'management-order-detail-responsive');
  await team.getByText(storedMessageFixture,{exact:true}).waitFor({timeout:45000});
  await assertInertMessage(team);
  console.log('DOGSTAR_AVT12_STORED_MESSAGE_PASS '+JSON.stringify({persisted:true,client:true,freshClient:true,management:true,scope:'ORDER_CONVERSATION_ONLY'}));
  const managerRecordUrl=origin+'/api/callable/getManagementOrderRecord';
  const managerDisconnect=route=>route.abort('failed');
  await team.route(managerRecordUrl,managerDisconnect);await team.reload();
  await team.getByText('Não foi possível abrir este pedido. Verifique sua conexão e seu acesso.',{exact:true}).waitFor({timeout:45000});
  assert.equal(await team.getByRole('heading',{name:selectedModel,exact:true}).count(),0);
  assert.equal(await team.getByText(storedMessageFixture,{exact:true}).count(),0);
  assert.equal(await team.getByRole('link',{name:'Voltar para pedidos',exact:true}).getAttribute('href'),'/atelier/pedidos');
  await team.unroute(managerRecordUrl,managerDisconnect);
  const managerRetry=team.waitForResponse(r=>r.url()===managerRecordUrl&&r.status()===200,{timeout:45000});
  await team.getByRole('button',{name:'Tentar consultar novamente'}).click();await managerRetry;
  await team.getByRole('heading',{name:selectedModel,exact:true}).waitFor({timeout:45000});
  await team.getByText(storedMessageFixture,{exact:true}).waitFor({timeout:45000});
  await visit(team,'/atelier/pedidos/'+quoteId+'/producao','getManagementOrderRecord',p=>p.getByRole('heading',{name:'Atualizar etapa'}),'management-production');
  await team.route(managerRecordUrl,managerDisconnect);await team.reload();
  await team.getByText('Não foi possível abrir este pedido. Verifique sua conexão e seu acesso.',{exact:true}).waitFor({timeout:45000});
  assert.equal(await team.getByRole('heading',{name:'Atualizar etapa'}).count(),0);
  await team.unroute(managerRecordUrl,managerDisconnect);
  const productionRetry=team.waitForResponse(r=>r.url()===managerRecordUrl&&r.status()===200,{timeout:45000});
  await team.getByRole('button',{name:'Tentar consultar novamente'}).click();await productionRetry;
  await team.getByRole('heading',{name:'Atualizar etapa'}).waitFor({timeout:45000});
  // Mutate production through real management UI, then sync a separately authenticated client.
  const stageChange=async(name)=>{
   const response=team.waitForResponse(r=>r.url()===origin+'/api/callable/updateProductionStage'&&r.status()===200,{timeout:45000});
   await team.getByRole('button',{name,exact:true}).click();await response;
  };
  await stageChange('Iniciar etapa');
  await stageChange('Concluir etapa');
  await stageChange('Iniciar etapa');
  await team.locator('input[type=range]').fill('40');
  await team.getByPlaceholder('Observação de andamento, material ou ajuste (opcional).').fill('Synthetic internal production note');
  await stageChange('Salvar progresso');
  const stage=await db.doc(root+'/orders/'+quoteId+'/productionStages/stage-modeling').get();
  const persisted=await db.doc(root+'/orders/'+quoteId).get();
  assert.equal(stage.data().progress,40);assert.equal(stage.data().status,'in_progress');
  assert.equal(persisted.data().status,'modeling');assert.equal(persisted.data().progress,11);
  await visit(client,'/cliente/pedidos/'+quoteId+'?atelierId='+tenant,'getClientOrderRecord',p=>p.getByLabel('Modelagem: 40%'),'client-production-synchronized');
  assert.equal(await client.getByText('Synthetic internal production note',{exact:true}).count(),0);
  assert.equal(await client.getByText('Data indisponível',{exact:true}).count(),0);
  const sync=client.waitForResponse(r=>r.url()===recordUrl&&r.status()===200,{timeout:45000});
  await client.getByRole('button',{name:'Atualizar acompanhamento'}).click();await sync;
  await client.getByLabel('Modelagem: 40%').waitFor({timeout:45000});
  // The active modeling stage is persisted; plan the same stage through the UI.
  await team.goto(origin+'/atelier/pedidos/'+quoteId+'/producao');
  // Select by the card containing the actual stage, not by an unrelated button.
  const planButton=team.getByRole('button',{name:'Planejar etapa',exact:true}).first();
  const planReply=team.waitForResponse(r=>r.url()===origin+'/api/callable/getProductionAssignees'&&r.status()===200,{timeout:45000});
  await planButton.click();await planReply;
  await team.getByLabel('Responsável da etapa').selectOption('synthetic-owner');
  await team.getByLabel('Prazo interno da etapa').fill('2027-12-15');
  const planned=team.waitForResponse(r=>r.url()===origin+'/api/callable/planProductionStage'&&r.status()===200,{timeout:45000});
  await team.getByRole('button',{name:'Salvar planejamento'}).click();const plannedResult=(await (await planned).json()).result;
  const plannedStage=(await db.doc(root+'/orders/'+quoteId+'/productionStages/'+plannedResult.stageId).get()).data();
  assert.equal(plannedStage.assignedTo,'synthetic-owner');assert.equal(plannedStage.deadline,'2027-12-15');
  await visit(team,'/atelier/clientes','listManagementClients',p=>p.getByText('Synthetic private customer',{exact:true}),'management-client-directory');
  await team.getByRole('searchbox',{name:'Pesquisar clientes'}).fill('no-match-synthetic');
  await team.getByText('Nenhum cliente encontrado nos registros carregados.',{exact:true}).waitFor();
  await team.getByRole('searchbox',{name:'Pesquisar clientes'}).fill('Synthetic');
  await team.getByText('Synthetic private customer',{exact:true}).waitFor();
  const clientId=(await db.doc(root+'/orders/'+quoteId).get()).data().clientId;
  await visit(team,'/atelier/clientes/'+clientId,'getManagementClient',p=>p.getByRole('heading',{name:'Synthetic private customer',exact:true}),'management-client-detail');
  await team.getByLabel('Nome de atendimento').fill('Synthetic updated service name');
  const editReply=team.waitForResponse(r=>r.url()===origin+'/api/callable/updateManagementClientName'&&r.status()===200,{timeout:45000});
  await team.getByRole('button',{name:'Salvar nome de atendimento'}).click();await editReply;
  await team.getByRole('heading',{name:'Synthetic updated service name',exact:true}).waitFor({timeout:45000});
  const savedClient=(await db.doc(root+'/clients/'+clientId).get()).data();
  assert.equal(savedClient.managementName,'Synthetic updated service name');assert.equal(savedClient.name,'Synthetic private customer');assert.equal(savedClient.email,'test@example.invalid');assert.equal(savedClient.userId,'synthetic-client');
  await visit(team,'/atelier/clientes','listManagementClients',p=>p.getByRole('heading',{name:'Synthetic updated service name',exact:true}),'management-client-directory-updated');
  await visit(team,'/atelier/equipe','listManagementTeam',p=>p.getByRole('heading',{name:'synthetic-assistant',exact:true}),'management-team');
  const assistantCard=team.getByRole('heading',{name:'synthetic-assistant',exact:true}).locator('..');
  await assistantCard.getByText('Editar permissões operacionais',{exact:true}).click();
  await assistantCard.getByLabel('Consultar clientes',{exact:true}).check();
  const grantReply=team.waitForResponse(r=>r.url()===origin+'/api/callable/updateManagementMemberPermissions'&&r.status()===200,{timeout:45000});
  await assistantCard.getByRole('button',{name:'Salvar permissões'}).click();await grantReply;
  await assistantCard.getByText('Permissões registradas: clients:read',{exact:true}).waitFor({timeout:45000});
  const assistantRef=db.doc(root+'/members/synthetic-assistant');assert.deepEqual((await assistantRef.get()).data().permissions,['clients:read']);
  const assistant=await createPage('synthetic-assistant',390);
  await visit(assistant,'/atelier/clientes/'+clientId,'getManagementClient',p=>p.getByRole('heading',{name:'Synthetic updated service name',exact:true}),'assistant-client-read-only');
  assert.equal(await assistant.getByRole('button',{name:'Salvar nome de atendimento'}).count(),0);
  await assistant.goto(origin+'/atelier/equipe');await assistant.getByText('Sua conta não pode consultar a equipe.',{exact:true}).waitFor({timeout:45000});
  await assistantCard.getByText('Editar permissões operacionais',{exact:true}).click();
  await assistantCard.getByLabel('Consultar clientes',{exact:true}).uncheck();
  const revokeReply=team.waitForResponse(r=>r.url()===origin+'/api/callable/updateManagementMemberPermissions'&&r.status()===200,{timeout:45000});
  await assistantCard.getByRole('button',{name:'Salvar permissões'}).click();await revokeReply;
  await assistantCard.getByText('Permissões registradas: Nenhuma específica',{exact:true}).waitFor({timeout:45000});
  assert.deepEqual((await assistantRef.get()).data().permissions,[]);
  await assistant.goto(origin+'/atelier/clientes/'+clientId);await assistant.getByText('Acesso não permitido.',{exact:true}).waitFor({timeout:45000});
  await assistant.context().close();
  await visit(team,'/atelier/financeiro','listManagementFinanceOrders',p=>p.getByRole('heading',{name:'Financeiro Dogstar Cap'}),'management-finance');
  await team.getByText('Recebimentos registrados',{exact:true}).waitFor();
  await visit(team,'/atelier/producao/kanban','listProductionBoard',p=>p.getByRole('heading',{name:'Etapas ativas por pedido'}),'management-kanban');
  await visit(team,'/atelier/dogstar','listManagementBriefings',p=>p.getByLabel('Cor: Jeans'),'management-dogstar-board');
  await team.getByRole('button',{name:'03 · Gestão'}).click();
  await team.getByText('Retenção de arquivos privados',{exact:true}).click();
  const retentionReply=team.waitForResponse(r=>r.url()===origin+'/api/callable/listPrivateRetentionCandidates'&&r.status()===200,{timeout:45000});
  await team.getByRole('button',{name:'Consultar arquivos'}).click();await retentionReply;
  await team.getByText('Identificador: '+orphanId,{exact:true}).waitFor({timeout:45000});
  const quotaView=team.getByRole('region',{name:'Quotas privadas do ateliê'});
  await quotaView.getByRole('heading',{name:'Quotas privadas do ateliê'}).waitFor();
  assert.equal(await quotaView.getByRole('progressbar').count(),4);
  const actualQuota=(await (await retentionReply).json()).result.quota;
  assert.equal(Number(await quotaView.getByRole('progressbar',{name:'Armazenamento reservado'}).getAttribute('max')),actualQuota.maxBytes);
  assert.equal(await team.getByRole('button',{name:'Descartar upload expirado'}).count(),0);
  for(const width of [390,1440]){
   await team.setViewportSize({width,height:900});
   assert.ok(await team.locator('html').evaluate(e=>e.scrollWidth<=innerWidth+1),'retention overflow at '+width);
   await team.screenshot({path:join(out,'management-retention-'+width+'.png'),fullPage:true});
  }
  report.pages.push({label:'management-retention',operation:'listPrivateRetentionCandidates',viewports:[390,1440],status:'PASS',limitations:'Read-only UI; authenticated cleanup tested separately in Node/workerd'});
  await visit(team,'/atelier/configuracoes/permissoes',null,p=>p.getByRole('heading',{name:'Permissões da minha conta'}),'management-permissions');
  const memberRef=db.doc(root+'/members/synthetic-owner'),priorMember=(await memberRef.get()).data();
  await memberRef.update({role:'assistant',permissions:['orders:read']});
  await team.getByRole('button',{name:'Atualizar permissões'}).click();
  await team.getByText('Perfil registrado: assistant.',{exact:false}).waitFor({timeout:45000});
  assert.equal(await team.getByText('Autorizado',{exact:true}).count(),1);
  await memberRef.set(priorMember);
  await team.getByRole('button',{name:'Atualizar permissões'}).click();
  await team.getByText('Perfil registrado: owner.',{exact:false}).waitFor({timeout:45000});
  assert.equal(await team.getByText('Não autorizado',{exact:true}).count(),0);
  await visit(client,'/cliente/pedidos','listLegacyClientOrders',p=>p.getByText('Nenhum pedido encontrado',{exact:true}),'client-shared-empty');
  assert.equal(await client.locator('a[href="/cliente/pedidos/'+quoteId+'?atelierId='+tenant+'"]').count(),0);
  await foreign.goto(origin+'/atelier/dogstar');await foreign.getByRole('heading',{name:'Área indisponível'}).waitFor({timeout:45000});
  assert.equal(await foreign.getByText(storedMessageFixture,{exact:true}).count(),0);
  await client.reload();await client.getByText('Nenhum pedido encontrado',{exact:true}).waitFor({timeout:45000});
  // Restart real application and browser processes, recreate stateless gateway,
  // retain only emulator data. No reuse of browser storage or seed.
  await browser.close();browser=undefined;
  const previousPid=server.pid;await stopNext();
  gateway=labGateway(jwk,cert,{legacyPortalEnabled:true,clock:()=>epoch*1000});
  await startNext();assert.notEqual(server.pid,previousPid);
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const restartedClient=await createPage('synthetic-client',390),restartedTeam=await createPage('synthetic-owner',1440);
  await visit(restartedClient,'/cliente/pedidos/'+quoteId+'?atelierId='+tenant,'getClientOrderRecord',p=>p.getByLabel('Modelagem: 40%'),'client-order-after-process-restart');
  await restartedClient.getByText(storedMessageFixture,{exact:true}).waitFor({timeout:45000});
  await visit(restartedTeam,'/atelier/pedidos/'+quoteId+'/producao','getManagementOrderRecord',p=>p.getByLabel('Modelagem: 40%'),'management-production-after-process-restart');
  assert.equal((await db.doc(root+'/orders/'+quoteId).get()).data().progress,11);
  assert.equal((await db.doc(root+'/orders/'+quoteId+'/productionStages/stage-modeling').get()).data().progress,40);
  report.restart={nextProcess:true,browserProcess:true,gatewayRecreated:true,emulatorsRetained:true,seedReused:false};
  // Separate real persisted order; keep the previous production restart proof intact.
  const cancelBrief=await call('createPublicQuoteRequest',{tenantSlug:'dogstar-cap',submissionKey:randomUUID(),input:{name:'Synthetic private customer',email:'test@example.invalid',category:'custom_cap',urgency:'normal',desiredDeliveryDate:'2027-12-15',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:'Synthetic cancellation fixture',quantity:2}},references:[]});
  const cancelQuote=await call('createQuoteDraft',{atelierId:tenant,requestId:cancelBrief.requestId,items:[{description:'Synthetic cancellation item',category:'material',quantity:2,unitPrice:100}],urgencyFee:0,shipping:0,discount:0,validUntil:'2028-01-01',depositPercentage:20,attemptId:randomUUID(),expectedPreviousQuoteId:null},'synthetic-owner');
  const cancelId=cancelQuote.quoteId,cancelPath=root+'/orders/'+cancelId;
  await call('publishQuote',{atelierId:tenant,quoteId:cancelId},'synthetic-owner');
  await call('respondToQuote',{atelierId:tenant,quoteId:cancelId,decision:'approved',comment:''},'synthetic-client');
  const uncancelled=(await db.doc(cancelPath).get()).data();assert.equal(uncancelled.status,'waiting_deposit');assert.equal(uncancelled.amountPaid,0);
  await visit(restartedTeam,'/atelier/pedidos/'+cancelId,'getManagementOrderRecord',p=>p.getByRole('button',{name:'Cancelar pedido sem recebimento',exact:true}),'management-unpaid-cancellation');
  await restartedTeam.getByLabel('Motivo interno do cancelamento').fill('Synthetic browser cancellation reason');
  await restartedTeam.getByRole('button',{name:'Cancelar pedido sem recebimento',exact:true}).click();
  const cancelReply=restartedTeam.waitForResponse(r=>r.url()===origin+'/api/callable/transitionOrderLifecycle',{timeout:45000});
  await restartedTeam.getByRole('button',{name:'Confirmar registro',exact:true}).click();assert.equal((await cancelReply).status(),200);
  await restartedTeam.getByText('Cancelado',{exact:true}).first().waitFor({timeout:45000});
  const cancelled=(await db.doc(cancelPath).get()).data();
  assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.amountPaid,0);assert.equal(cancelled.amountRemaining,0);
  assert.equal((await db.doc(cancelPath+'/payments/deposit').get()).data().status,'cancelled');
  assert.deepEqual(cancelled.approvedQuoteSnapshot,uncancelled.approvedQuoteSnapshot);
  assert.equal((await db.doc(cancelPath+'/statusHistory/lifecycle-cancelled').get()).data().reference,'Synthetic browser cancellation reason');
  await visit(restartedClient,'/cliente/pedidos/'+cancelId+'?atelierId='+tenant,'getClientOrderRecord',p=>p.getByText('Cancelado',{exact:true}),'client-cancelled-order');
  assert.equal(await restartedClient.getByText('Synthetic browser cancellation reason',{exact:true}).count(),0);
  assert.equal(await restartedClient.getByRole('button',{name:'Cancelar pedido sem recebimento'}).count(),0);
  await restartedClient.reload();await restartedClient.getByText('Cancelado',{exact:true}).first().waitFor({timeout:45000});
  await visit(restartedTeam,'/atelier/financeiro','listManagementFinanceOrders',p=>p.getByRole('heading',{name:'Financeiro Dogstar Cap'}),'management-finance-after-cancellation');
  await restartedTeam.getByText('Cancelado',{exact:true}).waitFor({timeout:45000});
  assert.equal((await db.doc(cancelPath).get()).data().status,'cancelled');
  // Finish the original persisted order, not a replacement record. The setup of
  // the remaining stages uses real gateway transitions. A synthetic legacy photo
  // metadata fixture exercises approval setup only; strict private-byte review
  // remains covered by the separate RTDB/workerd suite, not by this browser test.
  const originalPath=root+'/orders/'+quoteId;
  const originalSnapshot=(await db.doc(originalPath).get()).data().approvedQuoteSnapshot;
  const stageApi=(stageId,action)=>call('updateProductionStage',{atelierId:tenant,orderId:quoteId,stageId,action},'synthetic-owner');
  await stageApi('stage-modeling','complete');
  await stageApi('stage-production','start');await stageApi('stage-production','complete');
  await stageApi('stage-fitting','start');
  const syntheticPhotoId=randomUUID();
  await db.doc(originalPath+'/photos/'+syntheticPhotoId).create({atelierId:tenant,orderId:quoteId,stageId:'stage-fitting',storagePath:originalPath+'/production/'+syntheticPhotoId,caption:'Synthetic legacy approval fixture (no bytes)',originalName:'synthetic.png',contentType:'image/png',size:67,visibleToClient:true,uploadStatus:'ready',createdAt:new Date(),uploadedBy:'synthetic-owner'});
  await stageApi('stage-fitting','complete');
  const fitting=(await db.doc(originalPath+'/productionStages/stage-fitting').get()).data();
  assert.equal(fitting.status,'waiting_approval');assert.ok(fitting.pendingApprovalId);
  await call('respondToProductionApproval',{atelierId:tenant,orderId:quoteId,approvalId:fitting.pendingApprovalId,decision:'approved',comment:'Synthetic legacy approval'},'synthetic-client');
  await stageApi('stage-finishing','start');await stageApi('stage-finishing','complete');
  const awaitingFinal=(await db.doc(originalPath).get()).data();
  assert.equal(awaitingFinal.status,'waiting_final_payment');assert.ok(awaitingFinal.amountRemaining>0);
  const finalManagementRecord=await call('getManagementOrderRecord',{atelierId:tenant,orderId:quoteId},'synthetic-owner');
  assert.equal(finalManagementRecord.order.status,'waiting_final_payment');
  assert.equal(finalManagementRecord.paymentsRestricted,false);
  const fixturePhoto=finalManagementRecord.productionPhotos.find(p=>p.id===syntheticPhotoId);
  assert.equal(fixturePhoto.size,67);assert.equal(fixturePhoto.transport,'unavailable');
  await visit(restartedTeam,'/atelier/pedidos/'+quoteId,'getManagementOrderRecord',p=>p.getByRole('heading',{name:'Saldo final aguardando conferência'}),'management-final-payment');
  await restartedTeam.getByLabel('Referência da conferência',{exact:true}).fill('Synthetic final payment evidence');
  await restartedTeam.getByRole('button',{name:'Registrar saldo recebido',exact:true}).click();
  const finalPaymentReply=restartedTeam.waitForResponse(r=>r.url()===origin+'/api/callable/confirmOrderFinalPayment',{timeout:45000});
  await restartedTeam.getByRole('button',{name:'Confirmar saldo',exact:true}).click();assert.equal((await finalPaymentReply).status(),200);
  await restartedTeam.getByText('Pronto para envio',{exact:true}).first().waitFor({timeout:45000});
  const finalPaid=(await db.doc(originalPath).get()).data(),finalReceipt=(await db.doc(originalPath+'/payments/final').get()).data();
  assert.equal(finalPaid.amountRemaining,0);assert.equal(finalPaid.amountPaid,originalSnapshot.total);assert.equal(finalReceipt.amount,awaitingFinal.amountRemaining);
  await stageApi('stage-shipping','start');await stageApi('stage-shipping','complete');
  assert.equal((await db.doc(originalPath).get()).data().status,'shipped');
  await visit(restartedTeam,'/atelier/pedidos/'+quoteId,'getManagementOrderRecord',p=>p.getByRole('button',{name:'Registrar entrega confirmada',exact:true}),'management-delivery');
  await restartedTeam.getByLabel('Referência interna da conferência').fill('Synthetic verified delivery');
  await restartedTeam.getByRole('button',{name:'Registrar entrega confirmada',exact:true}).click();
  loseDeliveryReply=true;await restartedTeam.getByRole('button',{name:'Confirmar registro',exact:true}).click();
  const deliveryWarning='Alteração não confirmada. Atualize o pedido e confira o estado registrado antes de repetir.';
  try{
   await restartedTeam.getByText(deliveryWarning,{exact:true}).waitFor({timeout:45000});
   assert.equal(await restartedTeam.getByRole('alert').filter({hasText:deliveryWarning}).count(),1);
  }catch(error){
   console.error('DELIVERY_READBACK_FAILURE '+JSON.stringify({replyLossInjected:!loseDeliveryReply,storedStatus:(await db.doc(originalPath).get()).data()?.status,alertCount:await restartedTeam.getByRole('alert').count(),refreshActionPresent:await restartedTeam.getByRole('button',{name:'Atualizar pedido',exact:true}).count()>0}));throw error;
  }
  assert.equal(loseDeliveryReply,false);assert.equal((await db.doc(originalPath).get()).data().status,'delivered');
  assert.equal(await restartedTeam.getByRole('button',{name:'Registrar entrega confirmada',exact:true}).isDisabled(),true);
  const deliveryRefresh=restartedTeam.waitForResponse(r=>r.url()===managerRecordUrl&&r.status()===200,{timeout:45000});
  await restartedTeam.getByRole('button',{name:'Atualizar pedido',exact:true}).click();await deliveryRefresh;
  await restartedTeam.getByRole('button',{name:'Concluir pedido',exact:true}).waitFor({timeout:45000});
  await restartedTeam.getByLabel('Referência interna da conferência').fill('Synthetic verified closure');
  await restartedTeam.getByRole('button',{name:'Concluir pedido',exact:true}).click();
  const closureReply=restartedTeam.waitForResponse(r=>r.url()===origin+'/api/callable/transitionOrderLifecycle',{timeout:45000});
  await restartedTeam.getByRole('button',{name:'Confirmar registro',exact:true}).click();assert.equal((await closureReply).status(),200);
  await restartedTeam.getByText('Concluído',{exact:true}).first().waitFor({timeout:45000});
  const completed=(await db.doc(originalPath).get()).data();assert.equal(completed.status,'completed');assert.equal(completed.progress,100);assert.deepEqual(completed.approvedQuoteSnapshot,originalSnapshot);
  const deliveredHistory=(await db.doc(originalPath+'/statusHistory/lifecycle-delivered').get()).data(),completedHistory=(await db.doc(originalPath+'/statusHistory/lifecycle-completed').get()).data();
  assert.equal(deliveredHistory.reference,'Synthetic verified delivery');assert.equal(completedHistory.reference,'Synthetic verified closure');
  await visit(restartedClient,'/cliente/pedidos/'+quoteId+'?atelierId='+tenant,'getClientOrderRecord',p=>p.getByText('Concluído',{exact:true}),'client-completed-order');
  assert.equal(await restartedClient.getByText('Synthetic verified delivery',{exact:true}).count(),0);
  assert.equal(await restartedClient.getByText('Synthetic verified closure',{exact:true}).count(),0);
  assert.equal(await restartedClient.getByText('Synthetic final payment evidence',{exact:true}).count(),0);
  const finalRecord=await call('getClientOrderRecord',{atelierId:tenant,orderId:quoteId},'synthetic-client');
  assert.equal(finalRecord.order.status,'completed');assert.equal(finalRecord.order.progress,100);
  assert.ok(finalRecord.history.some(h=>h.id==='lifecycle-delivered'&&h.status==='delivered'));
  assert.ok(finalRecord.history.some(h=>h.id==='lifecycle-completed'&&h.status==='completed'));
  assert.deepEqual(finalRecord.history,[...finalRecord.history].sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt)||a.id.localeCompare(b.id)));
  const completedFresh=await createPage('synthetic-client',390);
  await visit(completedFresh,'/cliente/pedidos/'+quoteId+'?atelierId='+tenant,'getClientOrderRecord',p=>p.getByText('Concluído',{exact:true}),'client-completed-order-fresh-session');
  const completedPath='/cliente/pedidos/'+quoteId;
  await completedFresh.evaluate(p=>window.history.pushState(null,'',p),completedPath);
  await completedFresh.getByText('O pedido não existe ou não está vinculado à sua conta.',{exact:true}).waitFor({timeout:45000});
  assert.equal(await completedFresh.getByText('Concluído',{exact:true}).count(),0);
  assert.equal(await completedFresh.getByText(storedMessageFixture,{exact:true}).count(),0);
  const restoredScope=completedFresh.waitForResponse(r=>r.url()===recordUrl&&r.status()===200,{timeout:45000});
  await completedFresh.evaluate(p=>window.history.pushState(null,'',p),completedPath+'?atelierId='+tenant);await restoredScope;
  await completedFresh.getByText('Concluído',{exact:true}).first().waitFor({timeout:45000});
  expireNextClientRead=true;
  const deniedExpired=completedFresh.waitForResponse(r=>r.url()===recordUrl&&r.status()===401,{timeout:45000});
  await completedFresh.getByRole('button',{name:'Atualizar acompanhamento',exact:true}).click();await deniedExpired;
  assert.equal(expireNextClientRead,false);
  await completedFresh.getByText('Não foi possível abrir este pedido. Verifique sua conexão e seu acesso.',{exact:true}).waitFor({timeout:45000});
  assert.equal(await completedFresh.getByText('Concluído',{exact:true}).count(),0);
  assert.equal(await completedFresh.getByText(storedMessageFixture,{exact:true}).count(),0);
  const renewed=completedFresh.waitForResponse(r=>r.url()===recordUrl&&r.status()===200,{timeout:45000});
  await completedFresh.getByRole('button',{name:'Tentar consultar novamente',exact:true}).click();await renewed;
  await completedFresh.getByText('Concluído',{exact:true}).first().waitFor({timeout:45000});
  assert.equal((await db.doc(originalPath).get()).data().status,'completed');
  await completedFresh.context().close();
  assert.equal(report.errors.length,0,JSON.stringify(report.errors));
  // Controlled read-only benchmark. Close browser contexts and Next first to
  // exclude their requests from the loopback Firestore RPC counter. No paid
  // provider, mutation repetition, real Cloudflare isolate or billed CPU.
  await browser.close();browser=undefined;await stopNext();
  const beforeBenchmark=(await db.doc(originalPath).get()).data();
  const readCases=[
   ['listManagementBriefings',{atelierId:tenant},'synthetic-owner',r=>r.rows.some(x=>x.id===requestId)],
   ['listManagementQuotes',{atelierId:tenant},'synthetic-owner',r=>r.rows.some(x=>x.id===quoteId)],
   ['getManagementQuoteRecord',{atelierId:tenant,quoteId},'synthetic-owner',r=>r.quote.id===quoteId&&r.quote.status==='approved'],
   ['getManagementOrderRecord',{atelierId:tenant,orderId:quoteId},'synthetic-owner',r=>r.order.id===quoteId&&r.order.status==='completed'],
   ['getClientOrderRecord',{atelierId:tenant,orderId:quoteId},'synthetic-client',r=>r.order.id===quoteId&&r.order.status==='completed'],
   ['listClientOrders',{atelierId:tenant},'synthetic-client',r=>r.rows.some(x=>x.id===quoteId&&x.status==='completed')],
   ['listManagementFinanceOrders',{atelierId:tenant},'synthetic-owner',r=>r.rows.some(x=>x.id===quoteId&&x.status==='completed')],
  ];
  report.performance=[];
  for(const [operation,input,uid,validate] of readCases){
   const instance=labGateway(jwk,cert,{legacyPortalEnabled:true,clock:()=>epoch*1000});
   const sample=async()=>{
    const rpcs=labFirestoreRpcs,start=performance.now();
    const value=await call(operation,input,uid,instance);
    const wallMs=performance.now()-start,firestoreRpcs=labFirestoreRpcs-rpcs;
    assert.ok(validate(value),operation+' benchmark returned unexpected data');
    assert.ok(firestoreRpcs>0,operation+' benchmark did not read emulator');
    return {wallMs,firestoreRpcs};
   };
   const fresh=await sample(),warm=[];
   for(let i=0;i<WARM_SAMPLES;i++)warm.push(await sample());
   const metric={operation,environment:'NODE_GATEWAY_FIRESTORE_EMULATOR_SYNTHETIC_GOOGLE',freshInstance:{wallMs:Number(fresh.wallMs.toFixed(3)),firestoreRpcs:fresh.firestoreRpcs},warm:summarizeLabSamples(warm),billingCpu:'NOT_MEASURED',providerQuota:'NOT_MEASURED'};
   report.performance.push(metric);console.log('DOGSTAR_LAB_PERFORMANCE '+JSON.stringify(metric));
  }
  assert.equal(report.performance.length,7);
  assert.deepEqual((await db.doc(originalPath).get()).data(),beforeBenchmark);
  const linkedOrder=(await db.doc(originalPath).get()).data();
  const linkedQuote=(await db.doc(root+'/quotes/'+quoteId).get()).data();
  assert.equal(linkedOrder.requestId,requestId);
  assert.equal(linkedQuote.requestId,requestId);
  report.commercialCompletion={...commercialCompletion({replayIndex,nonce:process.env.DOGSTAR_QA_REPLAY_NONCE,orderId:quoteId,requestId}),linkedPublicRequestId:linkedOrder.requestId};
  console.log('PRIVATE_NEXT_PAGES_PASS '+JSON.stringify({pages:report.pages.length,calls:report.calls.length,viewports:[390,1440],actualPersistedQuoteOrderMessage:true,confirmedOrderReload:true,quoteRelogin:true,freshClientSession:true,retentionOrphanProtected:true,clientReadRecovery:true,missingOrderSafe:true,productionSynchronized:true,applicationProcessRestart:true,historyDatesRendered:true,ambiguousMessageReplay:true,clientQuoteReadRecovery:true,approvedQuoteOrderLink:true,clientIntakeTracking:true,managementDirectoryFinance:true,managementStagePlanning:true,managementPermissionRefresh:true,managementClientTeamMutation:true,unpaidCancellationPersisted:true,managementReadRecovery:true,managementBriefingRecovery:true,managementProductionRecovery:true,ambiguousPublishRecovered:true,finalPaymentPersisted:true,ambiguousDeliveryRecovered:true,completedOrderFreshSession:true,completedHistoryOrdered:true,reactiveOrderScope:true,reactiveOrderListScope:true,reactiveQuoteListScope:true,expiredSignedIdentityRecovery:true,controlledReadMetrics:true,foreignDenied:true}));
 }finally{
  await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
  await browser?.close();if(server&&server.exitCode===null&&server.signalCode===null){try{if(process.platform!=='win32')process.kill(-server.pid,'SIGTERM');else server.kill('SIGTERM');}catch{}}
  if(proxy)await new Promise(r=>proxy.close(r));await deleteApp(app);await rm(temp,{recursive:true,force:true});
 }
}
