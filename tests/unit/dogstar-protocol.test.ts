import {describe,expect,it} from 'vitest';
import {dogstarProtocolState} from '@/lib/dogstar-protocol';

describe('Dogstar receipt display',()=>{
  it('only confirms the exact in-memory server receipt',()=>{
    expect(dogstarProtocolState('request-123','request-123')).toBe('confirmed');
    expect(dogstarProtocolState('request-123',null)).toBe('unverified');
    expect(dogstarProtocolState('request-123','other-request')).toBe('unverified');
  });
  it('does not present malformed or oversized input as a protocol',()=>{
    for(const id of ['', 'a/b', 'hello world', '<script>', 'x'.repeat(129)])expect(dogstarProtocolState(id,id)).toBe('missing');
  });
});
