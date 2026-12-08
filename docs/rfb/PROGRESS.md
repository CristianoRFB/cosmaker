# S016/R011 — 2026-12-08

Source 5609f791b39c51e6d3a79364298dba282f66a6f7, branch feat/dogstar-official-20261205, PR #38 draft. Current CI [47993934538](https://github.com/CristianoRFB/cosmaker/actions/runs/47993934538) {"integration":"success","dogstar-spark-hosting":"success","usability":"success","dogstar-spark-feasibility":"success","verify":"success","dogstar-browser":"success"}; Spark [48/48 unit + 74/74 runtime](https://github.com/CristianoRFB/cosmaker/actions/runs/47993934538/job/147232569308). S015 checkpoint CI 47989748318 approved. First integrated CI 47992000069: 46/46 unit, 67/72 runtime; 10MiB Node data path success, wrong test expected 403 instead of existing 401 revoked; workerd represents no-body POST as empty stream, corrected bounded zero-byte validation. CI 47992574179 48/48+72/72 approved Spark; 47992871046 callable adapters all six jobs approved; 47993568450 image hardening 6/6, 48/48+74/74. Final monthly budget candidate passed Spark. Ten 1MiB chunks, exact 10MiB valid PNG real end-to-end, JPEG/WebP actual synthetic fixtures; Firestore manifest and quota, RTDB CAS, per-chunk/full SHA, resume/replay, no public download URL, signed synthetic user/AppCheck, receipt-bound upload, verified client and current scope, actual photo create/complete and reference complete/discard names and response shapes, added receipt header intentionally stricter. No data/byte loss on conflicts; pending/ready separation, discard tombstones fence stale writes, explicit private expiry/cleanup, unstarted pending metadata, retained tombstones/count. Global/tenant encoded storage, object count, daily/monthly traffic, UTC rollover, 1.6MB conservative per bounded RTDB response, 3.2MB chunk reservation, quota refusal before bytes. No automatic ready deletion, approved retention missing. PNG CRC+bounded streaming zlib/scanline validation, Adam7, JPEG structural markers and WebP container; no full decoder/malware cert. 8192px max dimension, 25M pixels, 64MiB decompressed PNG, no animated PNG/WebP, compatibility review required. Original photo/reference contracts preserved except required proof header and fail-closed discard state (rejected metadata retained). Fixed-scope RTDB OAuth candidate has synthetic signature tests, no live credentials or instance check. Metrics (actual local): [{"mode":"node","bytes":10485760,"downloadJsonBytes":13982070,"transportSubrequests":27,"completeJsonBytes":13982070,"wallMs":974,"nodeProcessCpuMicros":836489,"nodeRssDelta":52117504,"billingCpu":"NOT_MEASURED"},{"mode":"workerd","bytes":10485760,"downloadJsonBytes":13982070,"transportSubrequests":27,"completeJsonBytes":13982070,"wallMs":3254,"nodeProcessCpuMicros":139852,"nodeRssDelta":524288,"billingCpu":"NOT_MEASURED"}]. Transport subrequests exclude Google provider/OAuth; server operation bounds 14 per Firestore phase, 10 chunks, 20 RTDB cap, wrapper mapping max5; real billed CPU and TLS overhead unmeasured. Spark public plan storage 1GB/download 10GB/month, shared project usage must be audited; no paid plan enabled, no production writes. Matrix {"PASS":126,"NOT_RUN":293}, zero accepted rounds. Next: S017/R012: port client/management conversations, notifications and persistent tracking (exact TXT criteria); integrate typed Worker SDK file transport, private list/cleanup discovery and complete R010 cancellation/final delivery policy/restart proof as dependencies. Before activation: independently verify actual RTDB instance/IAM and App Check, full safe decoding/metadata, live Free CPU/memory and shared project quotas; approved retention and scheduler. No production until gates.

## S016 monthly budget candidate COMMITTED

Source 5609f791b39c51e6d3a79364298dba282f66a6f7; global and tenant daily + monthly traffic counters in the same transaction as reservation, UTC day/month rollover preserving storage/count; conservative 1.6MB per bounded RTDB response including margin. Synthetic tests deny daily and both monthly scopes before bytes, verify rollover. Official Spark storage/download caps: https://firebase.google.com/pricing/ ; TLS/protocol overhead: https://firebase.google.com/docs/database/usage/billing . Real project shared usage is unverified. CI [{"id":47993934538,"status":"in_progress","conclusion":null}]; image hardening CI [{"name":"dogstar-spark-hosting","status":"completed","conclusion":"success"},{"name":"integration","status":"completed","conclusion":"success"},{"name":"usability","status":"in_progress","conclusion":null},{"name":"verify","status":"completed","conclusion":"success"},{"name":"dogstar-browser","status":"completed","conclusion":"success"},{"name":"dogstar-spark-feasibility","status":"completed","conclusion":"success"}]. No production.

## S016 callable candidate 6/6 CI APPROVED; image hardening candidate

CI 47992871046 source 58f756f6a7da1e2938fb8c346cba9c35c14f2b42 all six jobs, 48/48 unit and 72/72 runtime, real 10MiB Node/workerd private references, actual photo callable create/complete, reference complete/discard, quotas, revocation and tombstones. New candidate: PNG bounded streaming zlib decode, scanline filters and Adam7, 64MiB decoded cap, reject animation; JPEG marker boundaries/no trailing bytes; real synthetic JPEG/WebP MIME roundtrip and invalid CRC-valid scanline fixture. No full JPEG/WebP decoding/malware guarantee. Source refs https://www.w3.org/TR/png/ and https://developers.cloudflare.com/workers/runtime-apis/web-standards/ . New proof required. No production.

## S016 attachment callable compatibility COMMITTED

Source 58f756f6a7da1e2938fb8c346cba9c35c14f2b42; original photo create and complete callable names/shapes, actual metadata created under orders:manage, metadata count quota, original reference complete/discard result shapes with required submission key header. Unstarted pending metadata can be discarded/expired, no late reservation. Per-phase Firestore request cap 14. Existing original Functions untouched; new frontend SDK transport still pending. CI [{"id":47992871046,"status":"in_progress","conclusion":null}]. No deployment.

## S016 first integrated CI — actual failures diagnosed

CI 47992000069 5/6 jobs pass, Spark 46/46 unit, 67/72 runtime. Node exact 10MiB upload/download and hash passed before revoked credential test expected 403 but actual existing auth returns 401. Node incomplete/corrupt/malformed/discard/expiry/quota/photo passed. All four workerd cases initially failed 400 due empty stream POST body not null; corrected by bounded empty-body read, rejecting any actual bytes. Revocation assertion corrected to existing 401 semantics. Separate production RTDB fixed-scope OAuth candidate committed d7e1c4e99785fa31a94f9ce636e82b3b51824b8d; no actual IAM/provider enable. Metrics local 10485760 bytes, 13982070 JSON, 27 transport subrequests, 3306ms whole scenario before later client download; billed CPU NOT_MEASURED. Retest.

## S016 real-runtime tests COMMITTED

Source a67e66083c7a1b35910b2f778ccd160a8fa9e889; real Node/workerd Firestore and RTDB, exact 10MiB valid synthetic PNG, resume, duplicate/divergent CAS, wrong tenant/capability, full digest, missing/corruption, invalid envelope, tombstone cleanup, quota, verified client and revocation, photo private transport and visibility. Metrics log local process CPU/RSS, wire bytes and subrequests, not billed Worker CPU. CI [{"id":47992000069,"status":"in_progress","conclusion":null}]. Original photo metadata is synthetic preexisting fixture; no callable create/complete frontend migration yet. No production.

## S016 private gateway candidate COMMITTED

Source 38a4fba7c5a7a2d853cc187ab89963af53787368; default-off routes, receipt-bound reference upload, verified manager/client access, photo metadata path, explicit server quota/expiry config, immutable manifest, staged complete/discard, no ready deletion, full hash before return, final access recheck and bounded subrequests. RTDB provider emulator-only; image validation is container-level. CI [{"id":47991607428,"status":"in_progress","conclusion":null}]. Tests next; no production.

## S016 transport primitives COMMITTED

Source 22348cd4f13a36812a30abac2b5f76d877c16c96; emulator-only bounded RTDB CAS, per-chunk and full SHA-256, tombstone fencing, exact chunk lengths and image container guards; optional operation-specific Firestore request budget. No production adapter. CI [{"id":47991229588,"status":"in_progress","conclusion":null}]. Next: domain auth, quota, ready/discard and tests.

## S016 BEFORE_WRITE

S015 source and checkpoint CI success. Preserve 10 MiB reference and existing signed identity/App Check, no public download URL. Separate default-off route; upload capability from original submission receipt only, manager read. Firestore quota/reservation state, RTDB immutable chunk CAS, tombstones prevent late write after discard, bounded SHA256 and image envelope; full decoder/malware proof separate. Explicit technical expiry config only; ready retention policy requires owner/legal decision. Actual provider/CPU limits not inferred from emulator. R011 criteria frozen. Historical receipts revalidated structurally, fresh full reading not asserted. Official docs: https://firebase.google.com/docs/database/rest/save-data ; https://firebase.google.com/docs/database/rest/auth ; https://developers.cloudflare.com/workers/platform/limits/ .

# S015 — 2026-12-08

Source a4d7c3376f3f6a1920f84a0c45409f7c960be2e2. CI [47989146849](https://github.com/CristianoRFB/cosmaker/actions/runs/47989146849) {"dogstar-browser":"success","usability":"success","verify":"success","dogstar-spark-feasibility":"success","integration":"success","dogstar-spark-hosting":"success"}; Spark [46/46 unit and 63/63 runtime](https://github.com/CristianoRFB/cosmaker/actions/runs/47989146849/job/147216847850). S014 final CI 47987089080 6/6 reconciled. S015 initial CI 47988559892 and 47988640808/47988879361 startup failure: recovery tests accidentally appended to workerd entrypoint, ReferenceError bearer is not defined; 39 hook failures in first run, not 39 domain defects. Restored default-only entrypoint, all cases preserved, actual overflow and commit-loss hook added. Ten added runtime scenarios in Node/workerd approved. Recovery uses immutable approved items/snapshot and fixed ID; manager-only, active tenant, request/client/approvedBy bindings; orphan known collections and 101-item overflow fail closed. Legacy measures/references captured currently (not historical). Lost response after actual emulator commit returns 503; re-read/retry recovers one order and audit. Private single-quote expiry idempotent. Safe customer projection selects approvedItems and strips arbitrary fields. Production default-off: manual entry bookkeeping, ordered stage actions, race guard, photo metadata approval gate, customer approval/change request, weighted progress and tracking, transactional history/actors/timestamps. No payment execution; final balance and ready photo metadata synthetic only. Shipping completion = shipped; original cancellation/finalize TODO, no invented arbitrary transition. True runtime restart and actual UI cutover pending. No release or costs activated. Firestore references https://firebase.google.com/docs/firestore/manage-data/transactions and https://firebase.google.com/docs/firestore/use-rest-api . Matrix {"PASS":110,"NOT_RUN":309}. Next: S016/R011: implement private upload/download transport with bounded chunks, manifests, checksum, complete/discard, tenant/user revocation, orphan retention and global quota; preserve 10 MiB and current reference contracts. Also close R010 cancellation/final delivery policy and true restart, and SDK cutover only after proof.

## S015 CI failure — isolated test entrypoint corrected

CI 47988559892 Spark 46/46 unit, runtime startup ReferenceError bearer is not defined, 15/54 runtime due 39 hook failures; exact failure in job 147214908810. Recovery cases accidentally appended to workerd module. Restored default-only workerd module, moved all six cases to Node runner, ensured test-only commit loss option and actual 101-item overflow proof. No assertions removed. Retest latest combined candidate; no blind rerun.

## S015 production candidate COMMITTED

Source ab1354aae2f11d490d776f4346b7f4ba53989eab; default-off production routes, authorized manual deposit record (not charge), stage order/status, monotonic concurrent progress, ready photo gate, client response and scoped tracking, audit. CI [{"id":47988879361,"status":"in_progress","conclusion":null}]; recovery CI [{"id":47988640808,"status":"in_progress","conclusion":null}]. Original finalization/update-progress TODO and no cancellation callable: no invented state mutation, shipping completion maps shipped. Final balance confirmation and upload bytes still pending. Tests use synthetic ready-photo metadata and explicitly reconciled balance fixture. No production.

## S015 recovery candidate COMMITTED

Source 19b80ebc27a8e4b7645ab15c542333215d2666e2; private default-off recovery and expiry, exact scope/bindings, immutable approved snapshot and approvedItems, orphan destination check, safe projections, current reference/measurement snapshot (not historical reconstruction), ambiguous response test hook in lab only. Corrected test option wiring and 101-item overflow proof; approved detail uses approvedItems. CI 47988559892 pending; new candidate retest. No production.

## S015 BEFORE_WRITE

S014 788132c93856274779160e6c9b0306143692dcff CI 47987089080 6/6; 46/46 and 53/53. {"PASS":101,"NOT_RUN":318}. Private recovery only orders:manage, exact fixed tenant, approved snapshot and approvedItems (not mutable draft), current client binding, deterministic order, orphan destination conflict and bounded fail-closed; no reopening quote or real charge. Customer projection whitelist typed nested fields. Actual ambiguous commit proof. Production transition contract existing Functions; explicit default-off, stage ordering, weighted progress, approval and balance guards, transaction history. AV-03/04/05/06/14/17/19. Historical receipt structural reuse, not a fresh full reread.

# S014/R009 — 2026-12-08

S014 admin 9defb976b614a969d026168cce05ebe9e5adecb7, CI 47986424662 6/6, Spark 45/45 and 47/47; draft 40a6c5243d00ab3991d6b80ba83ab2791dfef854, CI 47986654360 {"dogstar-spark-feasibility":"success","dogstar-browser":"success","verify":"success","usability":"success","integration":"success","dogstar-spark-hosting":"success"}, Spark 46/46 and 49/49; latest approval/order 788132c93856274779160e6c9b0306143692dcff, CI 47987089080: {"usability":"success","dogstar-spark-feasibility":"success","integration":"success","verify":"success","dogstar-browser":"success","dogstar-spark-hosting":"in_progress"}, Spark 46/46 unit, 53/53 runtime.

Admin default off; shared legacy commercial mutation calculation; signed and current lookup platformAdmin claim, active global profile inside transaction, fixed Dogstar target, state replacement and audit with REQUEST_TIME. Actual emulator and workerd test admin, stale claim, wrong tenant, denied permission, one concurrent trial and preserved operational suspension. No production mutation or billing. R009 draft/publish default off; shared money rules, 100 item atomic write, audit and superseded revision; real tests passed. Candidate separate default-off client detail/respond, signed and current verified email, bounded transactional query, exact final decision replay, deterministic order=quote ID and approved item/reference/measurement snapshots, initial deposit pending (no charge) or six stages, history/audit. Current approval proof passed. Explicit 100 item/measurement/response, five reference, 330 write, 40 RPC and 512 KiB limits; bigger legacy data blocked, not silently truncated. Legacy already approved without order recovery and private expiry scheduler not implemented. Stronger claim/profile/tenant and safe-money bounds intentionally stricter than Functions. No live claim/CPU/IAM/production proof, no UI cutover or independent audit. Matrix {"PASS":100,"NOT_RUN":319}, zero accepted rounds. Multiple broad CI runs justified by separate authorization and transaction migration slices; no blind reruns.

Next: Reconcile full CI; strengthen quote projection, actual measurement snapshots/overflow, lost commit proof, legacy approved-without-order recovery and SDK cutover. R010 state transitions/history and private attachment transport after gates.

## S014/R009 approval and deterministic order COMMITTED

Source 788132c93856274779160e6c9b0306143692dcff; separate default-off approval flag, signed+live verified email, exact fixed tenant, bounded transactional queries; approval/order with deterministic quote ID, approved item snapshots, reference metadata and latest measurement profile snapshot, pending deposit (no charge) or six production stages, history and audit in same commit. Replay of final decision checks durable order. No legacy approved-without-order repair yet. 100 item/measurement read ceilings, five references, 330 explicit write cap, 512 KiB REST bound; over-limit fails closed (migration of larger legacy history requires separate plan). Runtime tests added; CI [{"id":47987089080,"status":"queued","conclusion":null}]. Earlier admin CI [{"name":"integration","status":"completed","conclusion":"success"},{"name":"usability","status":"completed","conclusion":"success"},{"name":"dogstar-browser","status":"completed","conclusion":"success"},{"name":"dogstar-spark-feasibility","status":"in_progress","conclusion":null},{"name":"dogstar-spark-hosting","status":"in_progress","conclusion":null},{"name":"verify","status":"in_progress","conclusion":null}]. No production.

## S014/R009 quote draft and publish COMMITTED

Source 40a6c5243d00ab3991d6b80ba83ab2791dfef854; shared monetary/validation policy, scope-checked default-off draft and publish routes, batchGet up to 110 documents and explicit per-operation 104 write ceiling (default 16), versioned preconditions and audit. Real Node/workerd 100-item test and revision history. CI [{"id":47986654360,"status":"queued","conclusion":null}]. Admin candidate CI [{"name":"integration","status":"queued","conclusion":null},{"name":"usability","status":"queued","conclusion":null},{"name":"dogstar-browser","status":"queued","conclusion":null},{"name":"dogstar-spark-feasibility","status":"queued","conclusion":null},{"name":"dogstar-spark-hosting","status":"queued","conclusion":null},{"name":"verify","status":"queued","conclusion":null}]. Approval/order not exposed, need scoped query and recovery.

## S014 admin runtime COMMITTED

Source 9defb976b614a969d026168cce05ebe9e5adecb7; corrected dispatcher private operation classification, real emulator and workerd tests for global claim+profile, cross tenant, audit, inactive operational tenant, concurrent trial, no billing and default-off route. CI [{"id":47986424662,"status":"queued","conclusion":null}]. R009 next: preserve max100 items and avoid premature approval route.

## S014 admin source COMMITTED

Source e9b121b79ba8d86931506e8bb64c91456090b8b9; extracted existing commercial mutation calculation, explicit default-off flag, signed and current lookup claim, active global profile, fixed Dogstar target; full replacement and audit in one commit. CI [{"id":47986250715,"status":"queued","conclusion":null}]. No production data/charges. Runtime proof next.

## S014 BEFORE_WRITE

S013 11954d287902144afa57e7cad079065565f91751 CI 47985512484 6/6, 44/44 + 42/42. {"PASS":86,"NOT_RUN":333}. S014 choose fixed Dogstar restricted operation with separately default-off admin flag, shared pure policy, signed platformAdmin and current lookup claim (fail closed if absent), active platform profile within tx, full state replace and audit same commit, no billing. No TEST_ONLY override. R009 existing max100 items vs adapter max16 writes/40 RPC; do not silently reduce. AV-03/04/05/06/14/17/19. Prior exact SHA receipts structural only; fresh full read not asserted.

# S013 — 2026-12-08

S013 implementation 6b7a74c554d68faf3ec9fcd15f5aa7f918649699, CI 47985352862 six jobs successful. Current source 11954d287902144afa57e7cad079065565f91751, CI 47985512484: {"verify":"success","dogstar-spark-feasibility":"success","integration":"success","dogstar-spark-hosting":"in_progress","dogstar-browser":"in_progress","usability":"in_progress"}; Spark 44/44 unit and 42/42 runtime, SDK verify success.

S012 exact CI [47984201953](https://github.com/CristianoRFB/cosmaker/actions/runs/47984201953) six jobs green. S013 reuses Functions catalog and entitlements; shared pure projections, active Dogstar membership and owner/admin/settings feature scope, verified identity+App Check and transaction-scoped reads. Callable null/empty data accepted for void context only. No plan/feature invented. Existing core intake semantics unchanged (catalog has no approved production features). Literal nested entitlement map keys decoded safely; write encoder and update masks remain strict. Six actual Node/workerd cases prove pending, 3 plans, subscription statuses, trial exact deadline, wrong tenant/client/revoked/profile/member/atelier, feature scope and malicious input; stored TEST_ONLY override/config cannot enable probe and route absent. Read-only, no billing or state mutation; legacy platform admin mutation still Functions and requires separate authorized port. Current SDK client tests/build passed; no UI cutover. No production real provider, no independent audit, no deployment. Matrix {"PASS":84,"NOT_RUN":335}, zero accepted rounds.

Next: Reconcile final CI 47985512484; if failure use actual logs within AntiLoop. Then S014/R008-C08: map/port separately authorized platform commercial mutation, claim/live admin authorization and atomic audit; no billing, no production. Continue R009 quote lifecycle and private reference transport.

## S013 runtime and client COMMITTED

Source 11954d287902144afa57e7cad079065565f91751; real Firestore Emulator fixtures and Node/workerd tests of all plans, subscription status/trial boundary, forged benefits and TEST_ONLY, authenticated scopes and invalid state; SDK contract parsers and literal nested key regression. CI [{"id":47985512484,"status":"queued","conclusion":null}]. Prior [{"name":"dogstar-spark-feasibility","status":"in_progress","conclusion":null},{"name":"usability","status":"in_progress","conclusion":null},{"name":"verify","status":"in_progress","conclusion":null},{"name":"dogstar-browser","status":"in_progress","conclusion":null},{"name":"integration","status":"in_progress","conclusion":null},{"name":"dogstar-spark-hosting","status":"in_progress","conclusion":null}]. No production switch/billing.

## S013 commercial context COMMITTED

Source 6b7a74c554d68faf3ec9fcd15f5aa7f918649699; existing shared entitlement policy and exact callable projections; explicit read-only operations, transaction-scoped membership and settings authorization, no TEST_ONLY route or billing. Nested literal map-key decoding supports existing catalog keys; write mask unchanged. CI [{"id":47985352862,"status":"in_progress","conclusion":null}]. Next runtime tests.

## S013 BEFORE_WRITE

S012 551d189060ad90554d47e912c07ebab4701aedf0; CI 47984201953 all six jobs pass, 43/43 and 36/36. {"PASS":76,"NOT_RUN":343}. Select reuse of pure commercial policy over copied catalog or new plan definitions; exact context response and owner/admin/settings feature access, active member context even without quotes permission. Read-only Worker operations; no plan assignment or billing. Preserve existing basic intake semantics (no invented entitlement). TEST_ONLY execution absent, never enable allowTestOnly in Worker. AV-03/04/05/06/14/17/19. Structural historical receipts revalidated; fresh full reading not claimed.

# S012 — 2026-12-08

S012 gateway source 52f056ac47534960a2f7b8a8bc3f64dd39eb445a, CI 47983847311: six jobs {"dogstar-spark-feasibility":"success","dogstar-browser":"success","dogstar-spark-hosting":"success","verify":"success","integration":"success","usability":"success"}, Spark 43/43 unit and 36/36 runtime. Latest SDK-only source 551d189060ad90554d47e912c07ebab4701aedf0, CI 47984201953: {"dogstar-spark-hosting":"in_progress","verify":"success","usability":"in_progress","integration":"success","dogstar-browser":"in_progress","dogstar-spark-feasibility":"in_progress"}, Spark pending unit, pending runtime.

S011 exact CI [47981141862](https://github.com/CristianoRFB/cosmaker/actions/runs/47981141862) six jobs successful; 43/43 unit and 29/29 runtime. S012 shared public resolution extracted from Functions; fixed Dogstar slug and whitelist, active/publication states, explicit same-origin callable allowlist, request bounds and safe errors; creation guarded by App Check, HMAC, transaction; management detail uses verified RS256 identity, live profile/member/atelier and scope in transaction, App Check, fixed Dogstar mapping, explicit projection. Signed synthetic providers and actual Firestore Emulator in Node/workerd tested; owner/reader/writer reread same persisted Jeans quote; wrong tenant/client/no scope/revoked/missing/forged auth denied; unknown path/origin/oversize/activation gates denied. Gateway [CI](https://github.com/CristianoRFB/cosmaker/actions/runs/47983847311/job/147199340027) 43/43 + 36/36; full suite 6/6. SDK candidate uses httpsCallableFromURL, fixed same-origin paths, validated response IDs and reference capability paths, ISO Date conversion for existing formatter. No existing UI switched; browser management and reload via new gateway NOT_RUN. Metadata only, no attachment bytes. Public resolution disabled intake reports false; real provider/ingress/quotas and commercial entitlements still pending. No production deploy, no billing. Matrix {"PASS":69,"NOT_RUN":350}, zero accepted rounds.

Next: Inspect latest SDK candidate CI 47984201953 and fix actual failures within AntiLoop. Backend S012 already verified on 52f056ac47534960a2f7b8a8bc3f64dd39eb445a. Then S013/R008 commercial context/feature availability, TEST_ONLY disabled; continue private reference transport and frontend cutover only after gates.

## S012 SDK contract COMMITTED

Source 551d189060ad90554d47e912c07ebab4701aedf0; typed Firebase httpsCallableFromURL client candidate with fixed same-origin operations, response/protocol/reference validation, management timestamp conversion. Client not wired to live screens. Contract documentation and 3 root unit tests. Earlier gateway Spark CI 47983847311 passed 43/43 unit and 36/36 runtime. Latest CI 47984201953 [{"name":"dogstar-spark-hosting","status":"in_progress","conclusion":null},{"name":"verify","status":"in_progress","conclusion":null},{"name":"usability","status":"in_progress","conclusion":null},{"name":"integration","status":"in_progress","conclusion":null},{"name":"dogstar-browser","status":"queued","conclusion":null},{"name":"dogstar-spark-feasibility","status":"queued","conclusion":null}].

## S012 runtime COMMITTED

Source 52f056ac47534960a2f7b8a8bc3f64dd39eb445a; gateway workerd and Node actual emulator tests: signed identity/App Check, public projection and statuses, quote persistence, manager and read/write scope, wrong tenant/client/revoked/missing authentication, invalid route/envelope/origin and activation gates. CI [{"id":47983847311,"status":"queued","conclusion":null}]. No production changes. Prior [{"name":"integration","status":"completed","conclusion":"success"},{"name":"dogstar-spark-feasibility","status":"completed","conclusion":"success"},{"name":"usability","status":"in_progress","conclusion":null},{"name":"dogstar-browser","status":"in_progress","conclusion":null},{"name":"dogstar-spark-hosting","status":"in_progress","conclusion":null},{"name":"verify","status":"in_progress","conclusion":null}].

## S012 gateway COMMITTED

Source 657ea897bd4d72218b7f4d2a4b9d9ac9126b046a; shared resolver, callable envelope and explicit three-operation gateway; same-origin restriction, server-only enabled/intake flags, scoped management detail requiring Firebase identity/App Check and fresh transactional membership. CI [{"id":47983615958,"status":"in_progress","conclusion":null}]. Existing frontend not switched. Next runtime proof. Official callable contract: https://firebase.google.com/docs/functions/callable-reference ; IAM/Rules: https://firebase.google.com/docs/firestore/security/rules-conditions .

## S012 BEFORE_WRITE

S011 f8b401e2afd102996cf294f854be2fcdddbf8acb CI 47981141862 6/6, 43/43 unit and 29/29 runtime. {"PASS":71,"NOT_RUN":348}. S012 choose explicit named callable dispatcher over generic REST proxy or direct client admin access; preserve envelope/status, exact public field whitelist, management identity+scope in transaction, server-derived tenant. No production binding or UI cutover. Prior read receipts revalidated structurally, no claim of fresh complete reading. AV-03/04/05/06/14/17/19.

# S011 — 2026-12-08

S011 earlier source 4aa922f673e534484714553852104d2f8571b61e, CI 47980842896: Spark 42/42 unit, 29/29 runtime, jobs {"integration":"success","dogstar-browser":"success","dogstar-spark-hosting":"success","dogstar-spark-feasibility":"success","usability":"success","verify":"success"}. Latest source f8b401e2afd102996cf294f854be2fcdddbf8acb, CI 47981141862: {"verify":"queued","usability":"queued","dogstar-spark-feasibility":"queued","dogstar-browser":"queued","integration":"queued","dogstar-spark-hosting":"queued"}, unit pending, runtime pending.

S010 corrected CI [47978411280](https://github.com/CristianoRFB/cosmaker/actions/runs/47978411280) all six jobs success, 39/39 unit and 21/21 runtime. S011 shared transport-neutral commercial validator extracted from existing Functions, canonical model/color palette (Jeans #56779A), exact JSON fingerprint, same quote and pending reference metadata contract, opaque 20-char ID, tenant scope and explicit App Check. Existing callable error mapping retained; no frontend change. Earlier S011 Spark CI [42/42 + 29/29](https://github.com/CristianoRFB/cosmaker/actions/runs/47980842896/job/147189500957) proved full briefing, private reference metadata, invalid field/model/color and tenant closure, 20-way full commercial replay in Node and workerd, legacy seeded fingerprint and dropped successful commit response recovered on retry. First run [failure](https://github.com/CristianoRFB/cosmaker/actions/runs/47980678297/job/147188960094) all twenty Node requests 409; later success without retry patch shows intermittent contention; randomized bounded backoff on explicit ABORTED is a hypothesis, not certified causal fix. Latest source implements strict REQUEST_TIME createdAt/updatedAt in same commit (no arbitrary transforms, no ambiguous replay). Actual timestamp/retry retest still pending unless latest CI succeeded above. No file bytes or actual gateway/UI, no production changes, no independent audit. Matrix {"PASS":48,"NOT_RUN":371}, historical proof retained for reopened rows, zero accepted rounds.

Next: Inspect exact source CI 47981141862; if failure diagnose actual log within AntiLoop, not blind retries. Reconcile reopened criteria; then S012 public tenant resolution and restricted Worker callable gateway/management reread. No production activation.

## S011 timestamp parity COMMITTED

Source f8b401e2afd102996cf294f854be2fcdddbf8acb; Firestore REQUEST_TIME transforms for createdAt/updatedAt, atomic metadata and ledger; strict transform results confirmation and tests. No arbitrary transforms. Randomized backoff limited to explicit ABORTED; no ambiguous commit replay. CI https://github.com/CristianoRFB/cosmaker/actions/runs/47981141862 pending. Prior full domain runtime jobs: [{"name":"integration","status":"completed","conclusion":"success"},{"name":"dogstar-browser","status":"in_progress","conclusion":null},{"name":"dogstar-spark-hosting","status":"in_progress","conclusion":null},{"name":"dogstar-spark-feasibility","status":"completed","conclusion":"success"},{"name":"usability","status":"in_progress","conclusion":null},{"name":"verify","status":"in_progress","conclusion":null}].

## S011 AntiLoop patch 1

CI 47980678297 job 147188960094: 42/42 unit, 20/21 runtime; 20 same-key Node requests all returned 409, while the equivalent workerd and other runtime cases passed. Hypothesis: synchronized 10/20 ms retries amplify contention; randomized bounded exponential backoff only on explicit ABORTED, three attempts unchanged. Added sanitized response-code diagnostics, no relaxation. Official REST error guidance: https://firebase.google.com/docs/firestore/use-rest-api . Retest required.

## S011 full domain runtime COMMITTED

Source 4aa922f673e534484714553852104d2f8571b61e; real Node/workerd tests for full domain, pending reference metadata, exact fingerprint, legacy record replay, 20 simultaneous full submissions and ambiguous response recovery. CI [{"id":47980842896,"status":"queued","conclusion":null}] pending. Prior candidate jobs [{"name":"integration","status":"in_progress","conclusion":null},{"name":"verify","status":"completed","conclusion":"success"},{"name":"dogstar-spark-hosting","status":"in_progress","conclusion":null},{"name":"dogstar-spark-feasibility","status":"completed","conclusion":"failure"},{"name":"usability","status":"in_progress","conclusion":null},{"name":"dogstar-browser","status":"in_progress","conclusion":null}]. No production writes.

## S011 DOMAIN_COMMITTED

Source 8fe79d6816e1ccb62a4a1a39ac0d705a07f9ab17; shared intake-policy.ts extracted from original Functions validator preserving JSON fingerprint order, canonical catalog and callable errors. Worker candidate stages quote/reference metadata, 20-char opaque IDs and scoped replay. No production binding. Unit and existing Functions regression CI pending: [{"id":47980678297,"status":"in_progress","conclusion":null}]. Next real domain integration.

## S011 BEFORE_WRITE — S010 verified

S010 d0b38a03e5393f32ef24669e61457c9cd8209a10; CI 47978411280 all six jobs success, 39/39 unit, 21/21 runtime. Same-key and distinct concurrent cases passed Node and pinned workerd with real isolated Firestore. R006-C13 real provider pending. Matrix {"PASS":58,"NOT_RUN":361}. S011 scope: extract existing validator to shared transport-neutral TS, preserve normalized JSON ordering, Functions errors and non-Dogstar behavior; Worker stage quote/reference metadata only, real attachment transport remains pending. Compare copy vs extraction vs separate new schema: shared extraction chosen to avoid drift. Existing timestamps use DB serverTimestamp; Worker trusted clock candidate until server transforms proven. AV-03/04/05/06/14/17/19. No production route, credentials, billing or changes to visual. Prior exact-SHA structural receipts reused; fresh full read not claimed. READ_RECEIPTS_COMPLETE.

# S010 — 2026-12-08

Source d0b38a03e5393f32ef24669e61457c9cd8209a10, PR #38. CI 47978411280 source d0b38a03e5393f32ef24669e61457c9cd8209a10: {"dogstar-spark-hosting":"in_progress","usability":"queued","verify":"queued","integration":"queued","dogstar-browser":"in_progress","dogstar-spark-feasibility":"queued"}; unit pending, runtime pending.

Initial guard [47977904050](https://github.com/CristianoRFB/cosmaker/actions/runs/47977904050) passed six jobs, 37/37 unit and 15/15 prior runtime. Scoped staging candidate 774208 [CI log](https://github.com/CristianoRFB/cosmaker/actions/runs/47978088941/job/147180398857) passed 38/38 unit, but six new runtime cases blocked in startup (ERR_RUNTIME_FAILURE, exported address constant not handler; cleanup also failed). Corrected default-only Worker entrypoint by splitting test fixtures. Added canonical slug/atelier demo checks from existing Functions contract and direct count of persisted quote docs. Final corrected source status above. No fake concurrency PASS, no secrets, no deployment. HMAC uses normalized trusted address from server callback, not client header; actual ingress provenance not yet configured. App Check signed synthetic provider, not real provider. 64 KiB JSON before attestation/DB, not a change to attachment bytes. Domain stage test only; full product validator and migration compatibility still pending. Matrix {"PASS":50,"NOT_RUN":369}, no accepted rounds. No independent audit.

Next: Inspect corrected CI 47978411280 (source d0b38a03e5393f32ef24669e61457c9cd8209a10). If failure, diagnose exact log within AntiLoop; if pass, reconcile R006 and proceed S011/R007 business validator/staging. No production activation.

## S010 AntiLoop patch 1

CI 47978088941 job 147180398857: 38/38 unit PASS; workerd startup error Incorrect type for map entry 'address'; six new cases blocked by setup, cleanup also failed; prior 15 runtime PASS. Split test-only helper exports into intake-fixture.mjs, default-only Worker entrypoint. No guard/acceptance weakening. Retest required.

## S010 security parity SLICE_COMMITTED

Source a4a495cb49a59b906c19fc454787b4a5f88a779b; comparison against functions/src/public/tenant.ts found missing slug document identity and private atelier demo flag checks. Both enforced; additional tests for demo/inconsistent mapping and direct count of durable quotes in the isolated Firestore Emulator. Latest CI https://github.com/CristianoRFB/cosmaker/actions/runs/47978263656 pending. First S010 guard CI 47977904050 Spark job passed 37/37 unit and 15/15 prior runtime; new runtime proof not yet established. Production remains disabled.

## S010 runtime SLICE_COMMITTED

Source 774208b6a2c8cc493485222edcf9dbb69eb93463; stage restricted to generated quote/reference paths; real Firestore Emulator concurrency and signed synthetic App Check tests in Node and workerd; CI https://github.com/CristianoRFB/cosmaker/actions/runs/47978088941 pending. No production endpoint. Retest required.

## S010 guard SLICE_COMMITTED

Source e83099de8816d8588e3ba75d309ead3e86ba6661; same transaction rate/replay/tenant/domain stage, HMAC, body limit and App Check; unit tests written, CI pending. No production route. Next real emulator/workerd tests.

## S010 BEFORE_WRITE

Baseline 46d54d45ed9704523b1e7912b650de9d1a1b12ed; CI 47972795390 6/6. Original TXT R006/R007 read; existing Functions contract inspected. Structural read gate READ_RECEIPTS_COMPLETE using prior exact-SHA same-scope receipts; no claim of fresh full reading. Compare alternatives: in-memory limiter rejected (isolate-local), standalone counter rejected (quota and business write could diverge), transaction chosen (same commit and replay). No production route, no secret, no billing. AV-03/04/05/06/14/17/19. Rollback: revert candidate slice. Sources: https://firebase.google.com/docs/firestore/transaction-data-contention ; https://firebase.google.com/docs/app-check/custom-resource-backend ; https://developers.cloudflare.com/fundamentals/reference/http-headers/ .

# S008/S009 checkpoint — 2026-12-07 BRT / 2026-12-08 UTC

Code candidate d8fc7bce72af5d3f82bcfc4a5522bab03967ab23. [PR #38](https://github.com/CristianoRFB/cosmaker/pull/38). CI 47972344415 at d8fc7bce72af5d3f82bcfc4a5522bab03967ab23: {"dogstar-spark-hosting":"success","verify":"success","dogstar-browser":"success","dogstar-spark-feasibility":"success","integration":"success","usability":"success"}; Spark unit 33/33, runtime 15/15.

OAuth service account JWT uses WebCrypto RS256, fixed Google token endpoint, datastore-only scope, bounded cache; opt-in fixed-project REST adapter; no public route or credential. App Check verifier uses strict issuer/audience/project/app allowlist, expiry and bounded JWKS; no debug bypass. Actual workerd synthetic provider cases (OAuth/identity/App Check) passed on 9ac0d42 [log](https://github.com/CristianoRFB/cosmaker/actions/runs/47971473042/job/147158340801). Node Firestore emulator write regression corrected in fa5df0d, 14/15 runtime; workerd failure diagnosed as likely redirect:error incompatibility with pinned 2026-10-26 runtime. ff1d7d5 refuses all 3xx manually with no follow and no token forwarding; CI 32/33 unit showed one obsolete assertion, corrected in d8fc7bce72af5d3f82bcfc4a5522bab03967ab23. Full retest result above. No provider real, no production write/deploy, no billing. Matrix counts {"PASS":51,"NOT_RUN":368}, zero accepted rounds. [Preflight](PREFLIGHT-S008.json) reuses earlier exact-SHA receipts and revalidates read structure; no fresh full-read claim.

Next: Port existing intake rate/idempotency transaction to Worker with trusted address, HMAC salt, payload bound, App Check and tenant checks; test concurrency in emulator/workerd. Confirm full CI and real IAM/App Check configuration before activation.

## S008/S009 — regression correction

CI 47971151246 job 147157285755: 25/25 unit passed, 8/11 runtime passed; 3 Firestore write failures FIRESTORE_REJECTED. Static diff confirms write() omitted root argument after refactor, unlike read(). Fixed exact call; added assertions on full document names in emulator and production-candidate synthetic tests. No security weakening. New CI required. AntiLoop patch 1.

## S009 SLICE_COMMITTED — 2026-12-07

Source 9ac0d42064c5171e1fcd02ab776623800e9d56bd; App Check RS256/JWKS strict app allowlist and workerd test harness wired into real synthetic Firestore emulator CI. OAuth and identity provider responses simulated; no production egress or real bindings. New tests pending. Rate limiting/idempotent abuse protection and actual provider/IAM configuration still blocked. No change to production. S008 CI snapshot [{"name":"verify","id":147157285393,"status":"completed","conclusion":"success","failed":[]},{"name":"usability","id":147157285668,"status":"in_progress","conclusion":null,"failed":[]},{"name":"dogstar-spark-hosting","id":147157285726,"status":"in_progress","conclusion":null,"failed":[]},{"name":"integration","id":147157285731,"status":"completed","conclusion":"success","failed":[]},{"name":"dogstar-spark-feasibility","id":147157285755,"status":"completed","conclusion":"failure","unit":"success","failed":["Run node infrastructure/dogstar-spark/run.mjs"]},{"name":"dogstar-browser","id":147157285787,"status":"completed","conclusion":"success","failed":[]}].

## S008 SLICE_COMMITTED — 2026-12-07

Source 3cf3cbe176e46c6919118abcd85bc986c1f080cd — OAuth server-only token provider, fixed-project production candidate REST factory, synthetic credential tests. No route/IAM/secret provisioned. CI pending. Next S009 App Check and workerd test harness. Production blocked. Sources Google OAuth, Firestore REST, Cloudflare limits (2026-12-07).

## S008 BEFORE_WRITE — 2026-12-07

Baseline bc4aa9c5e2b4d29c983b37171be2aea33dd11f91; CI 47931604758 6/6 including structural matrix validation. R005/R006 criteria re-read from original TXT. Prior immutable same-scope preflight receipt manifest rechecked against canonical method tree, READ_RECEIPTS_COMPLETE; relevant security, integration and continuity norms retrieved again; no assertion of newly reading every document in full. Scope: server-only OAuth/datastore scope; fixed Google origin/project; workerd synthetic/emulator integration; no production IAM provisioning, no routes/deploy/billing. AV-03/04/05/06/07/14/17/19. Rollback by reverting candidate commits. S009 App Check follows.

## Acceptance validator correction — 2026-12-07

Remote inspection detected invalid generated Python syntax in 125ba71. Replaced the validator with explicit source (no templated string replacement); original evidence, source wording, 419 criteria, seven structural tests and CI step unchanged. Actual new validator CI pending. Source application 74ed0e3 remains six-job PASS; no deployment.

# Dogstar — 2026-12-07 / R005

Source SHA: 74ed0e3646a083b88085b4b4738f33c657f2148a. [CI corrected](https://github.com/CristianoRFB/cosmaker/actions/runs/47930588517). 20/20 unit and 11/11 runtime (4 Firestore + 7 RTDB). [Initial failure](https://github.com/CristianoRFB/cosmaker/actions/runs/47930124343/job/147016010754): 8/11 runtime, 3 failures on read-only commit; corrected via rollback and verified. CI snapshot: {"dogstar-spark-hosting":"success","verify":"success","usability":"success","dogstar-spark-feasibility":"success","integration":"success","dogstar-browser":"success"}. No production deployment, no billing, no client account. Matrix {"PASS":45,"NOT_RUN":374}; no accepted rounds. Read preflight https://github.com/CristianoRFB/cosmaker/blob/f12e992dffb00a58b40619a3a459c41732de3fe6/docs/rfb/PREFLIGHT-R005.json. Next: server-side OAuth/IAM adapter, workerd and App Check; no gateway activation until gates.

## S007 — focused correction / 2026-12-07

[CI 47930124343](https://github.com/CristianoRFB/cosmaker/actions/runs/47930124343) at a5d7d7687bd4aa961884cd0ddfb7f89dd337859c: unit step PASS; runtime 8/11 PASS, three FAIL. Stack traces identify COMMIT_UNKNOWN on no-write transaction endings (first and third runtime tests after successful writes, concurrent replay test). Existing write-commit confirmation remains strict. Corrected read-only path to close via rollback; added focused regression including close failure; adjusted commit-specific synthetic tests to actually stage a write. Retest pending, no acceptance/deploy. AntiLoop attempt 1; do not repeat without new evidence.

## S007 — REST transacional candidato / 2026-12-07

Adaptador isolado demo-cosmaker/127.0.0.1:18085 com tipos limitados, validação paths, commit/rollback, precondições, retries ABORTED, orçamento e callback de autorização em cada tentativa. Nenhuma rota, dependência nova, segredo ou infraestrutura produtiva. Testes sintéticos + emulador adicionados ao CI existente, ainda NOT_RUN no candidato no momento do commit. R005 não aceito. Próximo: verificar CI, corrigir regressões, validar workerd e OAuth/IAM antes de portar operações. RFB preflight registrado no commit anterior.

## S007 — BEFORE_WRITE / 2026-12-07

Preflight estrutural de leitura READ_RECEIPTS_COMPLETE; ver PREFLIGHT-R005.json. Candidata 23b383137165b554b37a632ccbef7a8d91e6f6e1 CI 47586283939 success; identidade ainda não homologada em produção. Próxima fatia: adaptador REST Firestore isolado, limites, rollback, conflitos e testes; sem ativar transporte produtivo, sem merge/deploy/billing. Rollback: reverter a fatia em branch, preservar dados e demo.

## S006 — identidade e autorização do gateway (2026-12-05)

O [CI 47585563195](https://github.com/CristianoRFB/cosmaker/actions/runs/47585563195), fonte `15771e1d73679eb2fbaa5db8b0b22017a01a88d1`, terminou SUCCESS nos seis jobs. Transporte fragmentado workerd/RTDB e OpenNext locais passaram; CPU faturável, capacidade Free e backend sem Functions continuam não comprovados.

Código candidato: `ed6ed4c201f90c5ee8dfc4c33ba9899a9341296c` (RS256, certificado Google/cache limitado, issuer/audience/projeto, consulta de estado e revogação via token de usuário, e-mail verificado, sem fallback para token unsigned); `6420580fe43de03cf1723619aa798bc436214687` (perfil, associação, ateliê ativo, escopo e isolamento de tenant a partir de leitor confiável). Testes sintéticos novos para assinatura, token de outro projeto, revogação, falhas de upstream e permissões. Status na gravação: [{"id":47586239127,"status":"queued","conclusion":null}]. Estes módulos são isolados; nenhuma rota ou transporte do produto foi conectado a eles. Certificados reais e contrato accounts:lookup, workerd, IAM e App Check ainda precisam homologação. A consulta pública continua dependente de Functions; nenhum deploy, merge, conta ou billing alterado. RFB main d7ee917af1b601604fc64a45ab2f5a4df8138a54 reconsultada; leitura completa/CLI e QA independente não comprovados.

Fontes: https://firebase.google.com/docs/auth/admin/verify-id-tokens ; https://firebase.google.com/docs/reference/rest/auth ; https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/ .

## S005 — Compatibilidade do runtime Spark (2026-12-05)

CI [47555513654](https://github.com/CristianoRFB/cosmaker/actions/runs/47555513654) falhou em dois jobs: workerd instalado aceita até `2026-10-26`, mas Miniflare e Wrangler solicitavam `2026-12-05`. Os quatro jobs de produto passaram. Commit de código `60e97746934d9703fe624a9d91500daac8c07360` fixa a data suportada na configuração local, compartilha o valor nos dois ambientes Miniflare e adiciona asserção de regressão no teste de hospedagem. Não atualiza dependências nem muda flags, visual, dados, rotas ou produção. [CI da correção](https://github.com/CristianoRFB/cosmaker/actions/runs/47585504874) estava enfileirado ao registrar; resultado NOT_RUN nesta sessão. Worker `cosmaker` encontrado e consultado somente em leitura, sem bindings; alias oficial Dogstar ainda ausente. Não se confirma runtime operacional, medição de CPU, orçamento gratuito ou publicação. RFB Method main `d7ee917af1b601604fc64a45ab2f5a4df8138a54`: AGENTS/bootstrap/catálogo/Compliance consultados; fila completa e CLI não executados, conformidade parcial. Nenhum merge, alteração Cloudflare, Firebase ou faturamento.

> Atualização 2026-12-05: o CI 47553806742 no código 5fec773c60abe98f430beb8e4601e2566cb70061 passou os quatro jobs (build/100 unitários, 17 integrações oficiais, usabilidade geral e 2 jornadas Dogstar em Chromium). Capturas próprias da Loja foram inspecionadas, incluindo página completa em 320/1440; diff de viewport 390 preserva geometria fora das três áreas de texto autorizadas. Isso não comprova paridade integral das telas privadas nem runtime produtivo. O usuário decidiu manter sem plano pago e preparar adaptação: ver docs/implementation/DOGSTAR_SPARK_ADAPTATION.md. NOT_DEPLOYED. Os parágrafos abaixo são checkpoint histórico e seus bloqueios locais não substituem este resultado de CI.

# Dogstar oficial — candidata não publicada

Base 939fedf6b64739ad096ab51f661120bbba827902, branch feat/dogstar-official-20261205. Patch conferido e aplicado em worktree isolado. Demo, main e checkout anterior preservados.

Implementado: 15 fotos/HTML verificados por SHA256; paleta compartilhada com Jeans; validação server-side de modelo/cor; idempotência transacional; guards Dogstar de App Check e limite (cinco novas solicitações por dez minutos, HMAC sem IP em claro); Rules contra membro Dogstar não verificado; painel privado com filtros/limites explícitos; entrada Cloudflare preparada e fechada; onboarding testado em emulador.

Verificações: 99 testes unitários originais passaram com adaptador de threads, sem mudar asserções; 7 testes cap-intake passaram pelo SDK/HTTP callable wrapper em harness local; 14 testes Node complementares passaram (roteamento, contratos, política, replay/concorrência, App Check/limite fail-closed, matriz Rules e onboarding CLI real/repetição/revogação). TypeScript raiz/Functions, lint e diff check executados. Harness não substitui Functions Emulator nem App Check real.

Local HTTP: /dogstar-cap-preview e /dogstar-storefront/index.html retornaram 200 em http://127.0.0.1:3107. Reabrir após emuladores/seed: node scripts/dev-dogstar-local.mjs. Não é URL pública nem prova de navegação em navegador.

Build: padrão bloqueou em spawn EPERM; alternativa threads compilou e falhou na geração estática com DataCloneError. Não existe artefato de produção aprovado. Chromium falhou em canais Mojo; CUA native pipe indisponível. Capturas próprias/diff 320/390/1440, paridade integral, Functions Emulator e Storage integral NOT_RUN.

O usuário confirmou cosmaker-7c53c (app web cosmaker) como projeto oficial compartilhado; não criar cosmaker-os-prod. Entrada autorizada dogstar-cap-oficial.on7.workers.dev; tenant dogstar-cap; mídia comercial autorizada para as 15 fotos. Imagens não entram no repo público.

Inventário autenticado: projeto ACTIVE, billingEnabled false, Auth config 404, Firestore/Functions list 403, nenhuma release de Rules. Ver PRODUCTION-INVENTORY.json. Um 403 não comprova ausência de recurso. Nenhuma infraestrutura, identidade, dado ou Worker produtivo foi alterado. CLI Firebase desconectado após as consultas; informou refresh token inválido. Credenciais não incluídas no código/documentação.

Bloqueios: Cloud Functions exige Blaze e o pedido proíbe plano pago; configuração produtiva/owner/operação/privacidade, build final e QA visual pendentes. Status NOT_DEPLOYED / INCOMPLETE. Não anunciar manutenção 503 ou demo como sistema operacional pronto. Instruções: docs/operations/DOGSTAR_RELEASE.md.

RFB parcial: leituras truncadas e gates executáveis do método não comprovados. Autorrevisão da mesma sessão, sem auditor independente. Próximo passo: resolver infraestrutura autorizada e validar build/runtime/browser antes de provisionar o tenant e publicar.


## S017 — SDK privado e comunicação candidata

# S017-B — private order communication and tracking candidate
Default-off gateway. Eight named messaging operations; linked verified client and order scope, manager orders:read/manage, no caller-chosen sender/recipient, ownerId checked against live membership for customer-to-owner notifications. Transactional idempotent message UUID, notification, quota and thread count. Existing canonical conversations/notifications, no migration or activation. Official Dogstar direct Rules deny conversations/notifications; demo and other tenants unchanged. Tracking typed SDK validates IDs, timestamps, statuses and strips unrelated fields. Browser UI not switched.
Limits: 30 messages/user/UTC day, 2000/thread, latest 50 with hasMore; older-message pagination not implemented. Notifications scoped to recipient and order, maximum 100 fail closed; pagination and global budgets/retention remain blockers. Legacy ambiguous threads rejected. Owner must be configured and active. No delivery outside app. No R012/R014 acceptance until real CI, rules, browser, provider and quota gates.
S017-A source d7ed694670e42ccc560807f6f742a8facf0f0569; CI 47999876073 verified lint/typecheck/unit/build/integration/Spark feasibility. B tests run both Node and workerd against isolated Firestore; proposed rule verification needs emulator gate. No production writes/billing.


S017-A final: CI 47999876073 all six jobs success, log 147252138818 reports eight private file SDK tests passed. S017-B published b38c85e685580195e1fa0d806723a9e2d2df8ee0, CI 48000793379 in progress at this checkpoint. Follow-up: reject non-string message input before trim, direct rules regression in actual Dogstar browser emulator before seeding, typed tracking parser tests. No matrix promotion or production activation.


S017-B final CI 48000793379: 6/6 success; Spark 48/48 unit and 76/76 emulator runtime, order messaging/notifications in both Node and workerd. S017-C a758a0300c990ab6b694d2a83587b98fd8e2fe02 CI 48001140616 five jobs green, browser completing at last observation. S017-D adds an opt-in order detail panel for client and management, existing visual unchanged when off, explicit matching tenant ID, no automatic polling or browser persistence, manual refresh, accessible loading/empty/error, same UUID for retries in current mounted session, no optimistic confirmation. No real UI gateway E2E yet, old order detail provider remains until cutover. Pending state does not persist across reload; confirmed records do. No production deployment or billing.


S017-C final 6/6 success CI 48001140616; 116/116 root unit, 3/3 tracking parser, 2/2 direct emulator Rules and 2/2 Dogstar browser tests. D panel commit 6a38ebccf4b3d3284f4c2c31ca1b2685cc8e3e03 CI 48001722515 in progress. Static review narrows role union and prevents mounting opt-in panel at all when disabled; no default render or auth side-effect. Latest follow-up CI pending.


S017-E: baseline 63cfb4417c917e46e8f7fb42c8e768650d5f8b28 CI 48001866805 6/6. Keyset paging uses previously read scoped document, exact raw timestamp and __name__ tiebreaker. Notification composite index candidate, not deployed. Daily/monthly global and tenant message reservations atomic with message+notification; replay before reservation; conservative lab limits only, not proof of real shared quota. Existing retention and legacy audit unresolved. Added actual Node/workerd pagination, forged cursor and cap/replay tests. UI manual older page buttons, no localStorage. Original acceptance criteria untouched; no production changes. Method preflight partial, historical receipts unchanged.
