"""Structural validation only; does not certify evidence authenticity."""
import json
import re
import sys
from collections import Counter
from pathlib import Path

STATES = {'PASS', 'FAIL', 'NOT_RUN', 'BLOCKED', 'N/A'}
ROUND_STATES = {'NOT_STARTED', 'IN_PROGRESS', 'IMPLEMENTED_UNVERIFIED',
                'VALIDATING', 'FAILED', 'BLOCKED', 'ACCEPTED', 'REOPENED'}
EVIDENCE = {'sha', 'environment', 'utc', 'procedure', 'expected', 'observed',
            'reference', 'responsible', 'limitations', 'next_action'}
ACCEPTANCE_GATES = ('no_open_p0_p1', 'no_open_high_critical', 'regression_pass',
                    'sha_matches', 'versioned', 'checkpoint_updated',
                    'authorizations_satisfied')


def validate(matrix, expected=None):
    errors, ids, rounds = [], set(), set()
    totals = Counter()
    for r in matrix['rounds']:
        rid, criteria, rs = r['id'], r['criteria'], r['status']
        if rid in rounds or not re.fullmatch(r'R\d{3}', rid):
            errors.append(f'{rid}: duplicate/invalid round')
        rounds.add(rid)
        if rs not in ROUND_STATES or not criteria:
            errors.append(f'{rid}: invalid status/empty criteria')
        for c in criteria:
            cid, state, ev = c['id'], c['status'], c.get('evidence', {})
            if cid in ids or not re.fullmatch(rid + r'-C\d{2}', cid):
                errors.append(f'{cid}: duplicate/invalid ID')
            ids.add(cid)
            totals[state] += 1
            if state not in STATES or c.get('mandatory') is not True:
                errors.append(f'{cid}: invalid state/mandatory flag')
            if state == 'PASS':
                if (not isinstance(ev, dict)
                        or any(not str(ev.get(k, '')).strip() for k in EVIDENCE)
                        or not re.fullmatch(r'[a-f0-9]{40}', str(ev.get('sha', '')))):
                    errors.append(f'{cid}: incomplete PASS evidence')
            if state == 'N/A' and not str(c.get('reason', '')).strip():
                errors.append(f'{cid}: N/A without reason')
            if rs == 'ACCEPTED' and state not in {'PASS', 'N/A'}:
                errors.append(f'{rid}: ACCEPTED with {cid} {state}')
            if isinstance(expected, dict) and expected.get(cid) != c.get('description'):
                errors.append(f'{cid}: criterion wording differs from source')
        if rs == 'ACCEPTED':
            for g in ACCEPTANCE_GATES:
                if r.get('acceptance_gates', {}).get(g) is not True:
                    errors.append(f'{rid}: ACCEPTED missing {g}')
    if rounds != {f'R{i:03d}' for i in range(1, 31)}:
        errors.append('round coverage must be exactly R001–R030')
    if expected is not None and ids != set(expected):
        errors.append('criterion coverage differs from source')
    return errors, dict(totals)


def source_ids(path):
    p = Path(path)
    if p.suffix == '.json':
        raw = json.loads(p.read_text(encoding='utf-8'))
        items = raw['criteria']
        out = {c['id']: c['description'] for c in items}
        if len(out) != len(items):
            raise ValueError('duplicate frozen criterion')
        return out
    return dict(re.findall(r'^(R\d{3}-C\d{2})\s+(.+)$',
                           p.read_text(encoding='utf-8'), re.M))


if __name__ == '__main__':
    m = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))
    expected = source_ids(sys.argv[2]) if len(sys.argv) > 2 else None
    errors, counts = validate(m, expected)
    if len(sys.argv) > 2 and Path(sys.argv[2]).suffix == '.json':
        frozen = json.loads(Path(sys.argv[2]).read_text(encoding='utf-8'))
        if m.get('source_sha256') != frozen['source_sha256']:
            errors.append('source SHA differs')
    print(json.dumps({'structural_errors': errors, 'counts': counts},
                     ensure_ascii=False, indent=2))
    sys.exit(bool(errors))
