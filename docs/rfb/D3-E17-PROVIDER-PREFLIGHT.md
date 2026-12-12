# D3-E17 — productive destination preflight (read-only)

- Cloudflare connector: Cosmaker/outros only, account 5fd47b2cd33c3e822b4db96354bd5f8f; account and workers subdomain on10 confirmed.
- GET subscriptions: HTTP 403; Free plan not affirmatively verified.
- GET settings/subdomain/deployments for cosmaker and dogstar-cap-oficial: HTTP 404. GET scripts returned two entries and neither expected name; do not infer a deletion or global absence from scoped access.
- No Worker created, changed, deleted or published. Primary/VOF untouched. No contract or billing change.
- Firebase cosmaker-7c53c remains intended target; no authorized ADC/IAM/App Check/live rules metadata obtained in this session. No actual tenant mapping or productive identity verified.
- Local OpenNext proof: [job 150169926347](https://github.com/CristianoRFB/cosmaker/actions/runs/48838006891/job/150169926347), dry-run bundle and local routes PASS; not remote release.
- Release BLOCKED: affirm Free account/billing and correct permissions, verify target Workers/creation authorization, Firebase metadata/IAM/rules/indexes/App Check, artifact + authorization, isolated rollback and operational acceptance. No on7 deployment or paid alternative.
