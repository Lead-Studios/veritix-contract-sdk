/**
 * @module utils/scval
 * Argument conversion helpers: TypeScript → Soroban `xdr.ScVal`.
 *
 * Every contract call has to marshal JavaScript values into Soroban's XDR
 * value type. These helpers are the single place that conversion happens for
 * call arguments, so the module implementations never duplicate it and never
 * let the underlying Stellar SDK raise its own opaque error.
 *
 * Depends on the `@stellar/stellar-sdk` peer dependency (>=12.3.0) restored
 * for the rebuild in issue #574.
 */
import { Address, nativeToScVal, scValToNative, StrKey, xdr } from '@stellar/stellar-sdk';

import { VeriTixError, VeriTixErrorCode } from './errors';

/** Inclusive bounds for the integer types {@link bigintToScVal} can encode. */
const U32_MAX = 0xffff_ffffn; // 2 ** 32 - 1
const U64_MAX = 0xffff_ffff_ffff_ffffn; // 2 ** 64 - 1
const I128_MIN = -(2n ** 127n);
const I128_MAX = 2n ** 127n - 1n;

/**
 * Error thrown when an address passed to {@link addressToScVal} is not a
 * valid Stellar account (G…) or contract (C…) strkey.
 *
 * Carrying a stable {@link code} lets callers branch on the failure without
 * string-matching, mirroring the pattern the SDK's `VeriTixError` will
 * introduce for the wider error surface (issues #585/#586).
 */
export class InvalidAddressError extends Error {
  /** Stable machine-readable discriminator for this error class */
  public readonly code = 'INVALID_ADDRESS';
  /** The offending address string */
  public readonly address: string;

  constructor(address: string, message?: string) {
    super(message ?? `addressToScVal: invalid Stellar address — expected a G… account or C… contract strkey, got "${address}"`);
    this.name = 'InvalidAddressError';
    this.address = address;
    // Maintain the correct prototype chain in environments that transpile classes
    Object.setPrototypeOf(this, InvalidAddressError.prototype);
  }
}

/**
 * Converts a Stellar account (G…) or contract (C…) address to an `ScVal` of
 * type `Address`.
 *
 * @param address - A valid Stellar account or contract address (strkey).
 * @throws {InvalidAddressError} if the address is not a valid strkey —
 *   validated here instead of letting the Stellar SDK throw its own error.
 */
export function addressToScVal(address: string): xdr.ScVal {
  if (!isValidAddressStrkey(address)) {
    throw new InvalidAddressError(address);
  }
  return new Address(address).toScVal();
}

/**
 * Converts a `bigint` to an `ScVal` of the requested numeric type.
 *
 * @param value - The integer value.
 * @param type  - `"i128"` for signed 128-bit, `"u64"` for unsigned 64-bit,
 *   `"u32"` for unsigned 32-bit (the type escrow/recurring/split ids use).
 * @throws {TypeError} if `value` is not a `bigint`.
 * @throws {VeriTixError} with code `InvalidInput` when `value` is outside the
 *   range the requested type can represent — caught locally instead of being
 *   sent to the host, which would reject it with an opaque conversion error.
 */
export function bigintToScVal(value: bigint, type: 'i128' | 'u64' | 'u32'): xdr.ScVal {
  if (typeof value !== 'bigint') {
    throw new TypeError('bigintToScVal: value must be a bigint');
  }
  if (type === 'u32' && (value < 0n || value > U32_MAX)) {
    throw new VeriTixError(
      VeriTixErrorCode.InvalidInput,
      `bigintToScVal: ${value} is out of range for u32 (0 to ${U32_MAX})`,
    );
  }
  if (type === 'u64' && (value < 0n || value > U64_MAX)) {
    throw new VeriTixError(
      VeriTixErrorCode.InvalidInput,
      `bigintToScVal: ${value} is out of range for u64 (0 to ${U64_MAX})`,
    );
  }
  if (type === 'i128' && (value < I128_MIN || value > I128_MAX)) {
    throw new VeriTixError(
      VeriTixErrorCode.InvalidInput,
      `bigintToScVal: ${value} is out of range for i128`,
    );
  }
  return nativeToScVal(value, { type });
}

/**
 * Converts a `boolean` to an `ScVal` of type `Bool`.
 *
 * @throws {TypeError} if `value` is not a boolean.
 */
export function boolToScVal(value: boolean): xdr.ScVal {
  if (typeof value !== 'boolean') {
    throw new TypeError('boolToScVal: value must be a boolean');
  }
  return xdr.ScVal.scvBool(value);
}

/**
 * Converts an integer `ScVal` to a JavaScript `bigint`.
 *
 * @throws {VeriTixError} with code `InvalidInput` when the value is not an
 *   integer or cannot be represented without losing precision.
 */
export function scValToBigint(val: xdr.ScVal): bigint {
  const native: unknown = scValToNative(val);
  if (typeof native === 'bigint') return native;
  if (typeof native === 'number' && Number.isSafeInteger(native)) return BigInt(native);
  throw new VeriTixError(
    VeriTixErrorCode.InvalidInput,
    `scValToBigint: expected an integer ScVal, got ${typeof native}`,
  );
}

/**
 * Converts a boolean `ScVal` to a JavaScript `boolean`.
 *
 * @throws {VeriTixError} with code `InvalidInput` when the value is not a
 *   boolean.
 */
export function scValToBoolean(val: xdr.ScVal): boolean {
  const native: unknown = scValToNative(val);
  if (typeof native === 'boolean') return native;
  throw new VeriTixError(
    VeriTixErrorCode.InvalidInput,
    `scValToBoolean: expected a boolean ScVal, got ${typeof native}`,
  );
}

/**
 * Converts an integer `ScVal` back to a JavaScript `number`.
 *
 * The read counterpart of {@link bigintToScVal} for call sites that expect a
 * small integer (for example a u32 id or a decimals value).
 *
 * @param val - The `ScVal` to decode.
 * @throws {VeriTixError} with code `InvalidInput` when the decoded value is not
 *   a number, or is a `bigint` outside the safe-integer range (in which case
 *   converting would silently lose precision).
 */
export function scValToNumber(val: xdr.ScVal): number {
  const native: unknown = scValToNative(val);
  if (typeof native === 'number') return native;
  if (typeof native === 'bigint') {
    if (native > BigInt(Number.MAX_SAFE_INTEGER) || native < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidInput,
        `scValToNumber: ${native} is outside the safe-integer range and would lose precision`,
      );
    }
    return Number(native);
  }
  throw new VeriTixError(
    VeriTixErrorCode.InvalidInput,
    `scValToNumber: expected an integer ScVal, got ${typeof native}`,
  );
}

/**
 * Converts a string `ScVal` to a JavaScript `string`.
 *
 * @throws {VeriTixError} with code `InvalidInput` when the value is not a
 *   string.
 * Converts a string `ScVal` to a JavaScript string.
 *
 * @throws {VeriTixError} with code `InvalidInput` when `val` is not a string.
 */
export function scValToString(val: xdr.ScVal): string {
  const native: unknown = scValToNative(val);
  if (typeof native === 'string') return native;
  throw new VeriTixError(
    VeriTixErrorCode.InvalidInput,
    `scValToString: expected a string ScVal, got ${typeof native}`,
  );
}

/**
 * Converts an integer `ScVal` to a JavaScript `bigint`.
 *
 * @throws {VeriTixError} with code `InvalidInput` when `val` is not an integer
 *   ScVal.
 */
export function scValToBigint(val: xdr.ScVal): bigint {
  const native: unknown = scValToNative(val);
  if (typeof native === 'bigint') return native;
  if (typeof native === 'number' && Number.isSafeInteger(native)) return BigInt(native);
  throw new VeriTixError(
    VeriTixErrorCode.InvalidInput,
    `scValToBigint: expected an integer ScVal, got ${typeof native}`,
  );
}

/**
 * Converts a boolean `ScVal` to a JavaScript boolean.
 *
 * @throws {VeriTixError} with code `InvalidInput` when `val` is not boolean.
 */
export function scValToBoolean(val: xdr.ScVal): boolean {
  const native: unknown = scValToNative(val);
  if (typeof native === 'boolean') return native;
  throw new VeriTixError(
    VeriTixErrorCode.InvalidInput,
    `scValToBoolean: expected a boolean ScVal, got ${typeof native}`,
  );
}

/**
 * Converts a UTF-8 `string` to an `ScVal` of type `String`.
 *
 * @throws {TypeError} if `value` is not a string.
 */
export function stringToScVal(value: string): xdr.ScVal {
  if (typeof value !== 'string') {
    throw new TypeError('stringToScVal: value must be a string');
  }
  return xdr.ScVal.scvString(value);
}

/**
 * Returns whether `address` is a valid Stellar account (G…) or contract (C…)
 * strkey. Kept internal to this module; the standalone public
 * `isValidStellarAddress` helper is scoped to issue #598.
 */
function isValidAddressStrkey(address: string): boolean {
  if (typeof address !== 'string') return false;
  return StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address);
}