/**
 * @file tests/utils/scval.test.ts
 * Unit tests for all ScVal conversion helpers in utils/scval.ts.
 */

import { Keypair, xdr, scValToNative } from '@stellar/stellar-sdk';
import {
  addressToScVal,
  bigintToScVal,
  boolToScVal,
  stringToScVal,
  scValToString,
  scValToBigint,
  scValToBoolean,
  scValToNumber,
} from '../../src/utils/scval';
import { VeriTixError, VeriTixErrorCode } from '../../src/utils/errors';

// stellar-sdk 17 exposes `.type` and plain properties; older releases use
// `.switch()` and accessor methods. CI runs both.
function armName(val: xdr.ScVal): string {
  const v = val as any;
  return typeof v.switch === 'function' ? v.switch().name : v.type;
}

function boolValue(val: xdr.ScVal): boolean {
  const v = val as any;
  return typeof v.b === 'function' ? v.b() : v.b;
}

describe('addressToScVal', () => {
  it('returns scvAddress for G address', () => {
    expect(armName(addressToScVal(Keypair.random().publicKey()))).toBe('scvAddress');
  });
  it('throws for invalid address', () => {
    expect(() => addressToScVal('bad')).toThrow();
  });
  it('accepts random keypair', () => {
    expect(armName(addressToScVal(Keypair.random().publicKey()))).toBe('scvAddress');
  });
});

describe('bigintToScVal i128', () => {
  it('encodes 0n', () => {
    expect(armName(bigintToScVal(0n, 'i128'))).toBe('scvI128');
  });
  it('encodes positive', () => {
    expect(armName(bigintToScVal(1_000_000n, 'i128'))).toBe('scvI128');
  });
  it('encodes negative', () => {
    expect(armName(bigintToScVal(-42n, 'i128'))).toBe('scvI128');
  });
  it('encodes MAX_I128', () => {
    expect(armName(bigintToScVal(170141183460469231731687303715884105727n, 'i128'))).toBe(
      'scvI128',
    );
  });
  it('encodes MIN_I128', () => {
    expect(armName(bigintToScVal(-170141183460469231731687303715884105728n, 'i128'))).toBe(
      'scvI128',
    );
  });
});

describe('bigintToScVal u64', () => {
  it('encodes 0n', () => {
    expect(armName(bigintToScVal(0n, 'u64'))).toBe('scvU64');
  });
  it('encodes positive', () => {
    expect(armName(bigintToScVal(9_999_999n, 'u64'))).toBe('scvU64');
  });
  it('encodes u64 max', () => {
    expect(armName(bigintToScVal(18446744073709551615n, 'u64'))).toBe('scvU64');
  });
});

describe('bigintToScVal u32', () => {
  it('encodes 0n', () => {
    expect(armName(bigintToScVal(0n, 'u32'))).toBe('scvU32');
  });
  it('encodes 2**32 - 1 (u32 max)', () => {
    expect(armName(bigintToScVal(4294967295n, 'u32'))).toBe('scvU32');
  });
  it('round-trips 2**32 - 1', () => {
    expect(scValToNumber(bigintToScVal(4294967295n, 'u32'))).toBe(4294967295);
  });
  it('rejects 2**32 with a typed error', () => {
    expect(() => bigintToScVal(4294967296n, 'u32')).toThrow(VeriTixError);
    try {
      bigintToScVal(4294967296n, 'u32');
    } catch (err) {
      expect((err as VeriTixError).code).toBe(VeriTixErrorCode.InvalidInput);
    }
  });
  it('rejects negative values', () => {
    expect(() => bigintToScVal(-1n, 'u32')).toThrow(VeriTixError);
  });
});

describe('stringToScVal', () => {
  it('returns scvString', () => {
    expect(armName(stringToScVal('hello'))).toBe('scvString');
  });
  it('encodes empty string', () => {
    expect(armName(stringToScVal(''))).toBe('scvString');
  });
});

describe('boolToScVal', () => {
  it('encodes true', () => {
    const v = boolToScVal(true);
    expect(armName(v)).toBe('scvBool');
    expect(boolValue(v)).toBe(true);
  });
  it('encodes false', () => {
    const v = boolToScVal(false);
    expect(armName(v)).toBe('scvBool');
    expect(boolValue(v)).toBe(false);
  });
});

describe('scValToString', () => {
  it('extracts string', () => {
    expect(scValToString(xdr.ScVal.scvString('test-event'))).toBe('test-event');
  });
  it('extracts empty string', () => {
    expect(scValToString(xdr.ScVal.scvString(''))).toBe('');
  });
  it('throws for Bool', () => {
    expect(() => scValToString(xdr.ScVal.scvBool(true))).toThrow();
  });
  it('throws for void', () => {
    expect(() => scValToString(xdr.ScVal.scvVoid())).toThrow();
  });
  it('round-trips', () => {
    expect(scValToString(stringToScVal('abc'))).toBe('abc');
  });
});

describe('scValToBigint', () => {
  it('extracts from i128', () => {
    expect(scValToBigint(bigintToScVal(12345n, 'i128'))).toBe(12345n);
  });
  it('extracts from u64', () => {
    expect(scValToBigint(bigintToScVal(99n, 'u64'))).toBe(99n);
  });
  it('handles 0n', () => {
    expect(scValToBigint(bigintToScVal(0n, 'i128'))).toBe(0n);
  });
  it('handles negative', () => {
    expect(scValToBigint(bigintToScVal(-1n, 'i128'))).toBe(-1n);
  });
  it('throws for string', () => {
    expect(() => scValToBigint(xdr.ScVal.scvString('x'))).toThrow();
  });
  it('throws for Bool', () => {
    expect(() => scValToBigint(xdr.ScVal.scvBool(true))).toThrow();
  });
});

describe('scValToBoolean', () => {
  it('extracts true', () => {
    expect(scValToBoolean(xdr.ScVal.scvBool(true))).toBe(true);
  });
  it('extracts false', () => {
    expect(scValToBoolean(xdr.ScVal.scvBool(false))).toBe(false);
  });
  it('throws for string', () => {
    expect(() => scValToBoolean(xdr.ScVal.scvString('true'))).toThrow();
  });
  it('throws for void', () => {
    expect(() => scValToBoolean(xdr.ScVal.scvVoid())).toThrow();
  });
  it('round-trips with boolToScVal', () => {
    expect(scValToBoolean(boolToScVal(true))).toBe(true);
    expect(scValToBoolean(boolToScVal(false))).toBe(false);
  });
});

describe('scValToNumber', () => {
  it('extracts from u64', () => {
    expect(scValToNumber(bigintToScVal(42n, 'u64'))).toBe(42);
  });
  it('extracts 0', () => {
    expect(scValToNumber(bigintToScVal(0n, 'u64'))).toBe(0);
  });
  it('throws for string', () => {
    expect(() => scValToNumber(xdr.ScVal.scvString('42'))).toThrow();
  });
});

describe('Round-trip conversions', () => {
  it('i128 positive values', () => {
    for (const v of [0n, 1n, 1_000_000n]) expect(scValToBigint(bigintToScVal(v, 'i128'))).toBe(v);
  });
  it('i128 negative values', () => {
    for (const v of [-1n, -42n, -1_000_000n])
      expect(scValToBigint(bigintToScVal(v, 'i128'))).toBe(v);
  });
  it('u64 values', () => {
    for (const v of [0n, 1n, 99n]) expect(scValToBigint(bigintToScVal(v, 'u64'))).toBe(v);
  });
  it('string values', () => {
    for (const s of ['', 'hello', 'ticket-uuid']) expect(scValToString(stringToScVal(s))).toBe(s);
  });
  it('bool values', () => {
    expect(scValToBoolean(boolToScVal(true))).toBe(true);
    expect(scValToBoolean(boolToScVal(false))).toBe(false);
  });
  it('large i128 round-trip', () => {
    const big = 170141183460469231731687303715884105727n;
    expect(scValToBigint(bigintToScVal(big, 'i128'))).toBe(big);
  });
  it('scValToBigint(bigintToScVal(0n, i128)) === 0n', () => {
    expect(scValToBigint(bigintToScVal(0n, 'i128'))).toBe(0n);
  });
});

const CONTRACT_ADDRESS = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
const I128_MAX = 170141183460469231731687303715884105727n;

describe('bigintToScVal i128 round-trip', () => {
  it('encodes then decodes back to the original i128', () => {
    const v = 123_456_789n;
    expect(scValToBigint(bigintToScVal(v, 'i128'))).toBe(v);
  });

  it('round-trips a negative i128 (-1n)', () => {
    expect(scValToBigint(bigintToScVal(-1n, 'i128'))).toBe(-1n);
  });

  it('round-trips i128::MAX', () => {
    expect(scValToBigint(bigintToScVal(I128_MAX, 'i128'))).toBe(I128_MAX);
  });
});

describe('addressToScVal round-trip', () => {
  it('round-trips a G-address', () => {
    const g = Keypair.random().publicKey();
    expect(scValToNative(addressToScVal(g))).toBe(g);
  });

  it('round-trips a C-address', () => {
    expect(scValToNative(addressToScVal(CONTRACT_ADDRESS))).toBe(CONTRACT_ADDRESS);
  });
});

describe('stringToScVal round-trip', () => {
  it('round-trips a string', () => {
    const s = 'event-ticket-abc';
    expect(scValToString(stringToScVal(s))).toBe(s);
  });
});

describe('boolToScVal round-trip', () => {
  it('round-trips true', () => {
    expect(scValToBoolean(boolToScVal(true))).toBe(true);
  });

  it('round-trips false', () => {
    expect(scValToBoolean(boolToScVal(false))).toBe(false);
  });
});

describe('scValToNumber from u32', () => {
  it('extracts a number from a u32 ScVal', () => {
    expect(scValToNumber(xdr.ScVal.scvU32(42))).toBe(42);
  });

  it('extracts zero from a u32 ScVal', () => {
    expect(scValToNumber(xdr.ScVal.scvU32(0))).toBe(0);
  });
});
