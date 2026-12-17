/**
 * @module modules/escrow
 * EscrowModule — escrow reads and writes against the VeriTix contract
 * (issues #456, #459, and auto-release deadline checking).
 *
 * Provides methods for listing escrows by role, querying aggregate stats,
 * transferring beneficiary rights, and triggering auto-release with deadline
 * validation.
 */
import {
  Account as StellarAccount,
  Keypair,
  nativeToScVal,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import type { Transaction } from '@stellar/stellar-sdk';

import type { EscrowRecord, TicketEscrowParams, TransactionResult } from '../types';
import { toHex, utf8ToBytes } from '../utils/bytes';
import { VeriTixError, VeriTixErrorCode } from '../utils/errors';
import { escrowIdToScVal } from '../utils/escrow-id';
import {
  DUMMY_PUBLIC_KEY,
  assertValidAddress,
  isValidStellarAddress,
  ledgersFromDate,
} from '../utils/network';
import type { NetworkConfig } from '../utils/network';
import { addressToScVal, bigintToScVal } from '../utils/scval';
import {
  buildContractCall,
  simulateTransaction,
  submitTransaction,
} from '../utils/transaction';

/** Result of {@link EscrowModule.getEscrowStats}. */
export interface EscrowStats {
  /** Total number of escrows */
  total: number;
  /** Number of active (unreleased, unrefunded) escrows */
  active: number;
  /** Number of settled (released or refunded) escrows */
  settled: number;
  /** Total value locked across all escrows (in stroops) */
  totalValue: bigint;
}

/** Input for {@link EscrowModule.createEscrow}. */
export interface CreateEscrowInput {
  /** Account that will receive the funds on release. Must differ from the depositor. */
  beneficiary: string;
  /** Amount to lock, in the token's smallest unit. Must be greater than zero. */
  amount: bigint;
  /** Ledger after which the depositor may reclaim the funds. Must be in the future. */
  expiryLedger: number;
  /** Depositor. Defaults to the client's signer. */
  depositor?: string;
  /** Token being escrowed. Defaults to this contract (the VeriTix token). */
  token?: string;
}

/** Result of {@link EscrowModule.createEscrow}: the confirmed transaction plus the new escrow's id. */
export interface CreateEscrowOutcome extends TransactionResult {
  /** Id of the escrow the contract created (`0n` if the contract returned none). */
  escrowId: bigint;
}

type Signer = (tx: Transaction) => Promise<Transaction>;

/** Upper bound on {@link EscrowModule.getEscrowsBatch}, one `u32` per argument. */
export const MAX_ESCROW_BATCH_SIZE = 100;

type SubmitCapableServer = NonNullable<EscrowModule['server']> & {
  sendTransaction: NonNullable<NonNullable<EscrowModule['server']>['sendTransaction']>;
  getTransaction: NonNullable<NonNullable<EscrowModule['server']>['getTransaction']>;
};

function isSubmitCapableServer(server: EscrowModule['server']): server is SubmitCapableServer {
  return (
    !!server &&
    typeof server.sendTransaction === 'function' &&
    typeof server.getTransaction === 'function'
  );
}

export class EscrowModule {
  /** Soroban RPC server; tests inject a mock on this field. */
  server: {
    simulateTransaction(tx: Transaction): Promise<unknown>;
    getAccount?(address: string): Promise<unknown>;
    sendTransaction?(tx: Transaction): Promise<{ status: string; hash?: string }>;
    getTransaction?(hash: string): Promise<{ status: string; ledger?: number }>;
    getLatestLedger?(): Promise<{ sequence: number }>;
  } | null = null;

  protected readonly config: NetworkConfig;
  protected readonly keypair?: Keypair;
  private signer?: Signer;

  constructor(config: NetworkConfig, keypair?: Keypair) {
    this.config = config;
    this.keypair = keypair;
  }

  /**
   * Overrides the write-signing path for wallet-based flows: instead of
   * signing locally with a keypair, the returned transaction of `signer` is
   * used as-is.
   */
  setSigner(signer: Signer): void {
    this.signer = signer;
  }

  // -------------------------------------------------------------------------
  // Read operations
  // -------------------------------------------------------------------------

  /**
   * Returns escrow IDs where the given address is the depositor.
   *
   * Reads `get_escrows_by_depositor(depositor) -> Vec<u32>`, the entrypoint the
   * contract actually exposes (#840). Failures propagate rather than being
   * reported as an empty list, so a contract or RPC problem is never mistaken
   * for "this depositor has no escrows".
   *
   * @param address - Stellar address to query as depositor.
   * @returns Array of escrow IDs (bigint).
   */
  async getEscrowsByDepositor(address: string): Promise<bigint[]> {
    assertValidAddress(address, 'depositor');
    const result = await this.read('get_escrows_by_depositor', [addressToScVal(address)]);
    if (!Array.isArray(result)) return [];
    return result.map((id) => (typeof id === 'bigint' ? id : BigInt(String(id))));
  }

  /** @deprecated Use {@link getEscrowsByDepositor}; alias kept for (#840). */
  getDepositorEscrows(address: string): Promise<bigint[]> {
    return this.getEscrowsByDepositor(address);
  }

  /**
   * Returns escrow IDs where the given address is the beneficiary.
   *
   * Reads `get_escrows_by_beneficiary(beneficiary) -> Vec<u32>`, the entrypoint
   * the contract actually exposes (#841). Failures propagate rather than being
   * swallowed as an empty list.
   *
   * @param address - Stellar address to query as beneficiary.
   * @returns Array of escrow IDs (bigint).
   */
  async getEscrowsByBeneficiary(address: string): Promise<bigint[]> {
    assertValidAddress(address, 'beneficiary');
    const result = await this.read('get_escrows_by_beneficiary', [addressToScVal(address)]);
    if (!Array.isArray(result)) return [];
    return result.map((id) => (typeof id === 'bigint' ? id : BigInt(String(id))));
  }

  /** @deprecated Use {@link getEscrowsByBeneficiary}; alias kept for (#841). */
  getBeneficiaryEscrows(address: string): Promise<bigint[]> {
    return this.getEscrowsByBeneficiary(address);
  }

  /**
   * Reports whether an escrow has been settled (released or refunded).
   *
   * One `is_escrow_settled` round trip instead of fetching the whole record and
   * inspecting `released`/`refunded` client-side.
   *
   * @param id - Escrow ID to query.
   * @returns `true` when the contract reports the escrow as settled.
   */
  async isSettled(id: bigint): Promise<boolean> {
    const result = await this.read('is_escrow_settled', [bigintToScVal(id, 'u32')]);
    return result === true;
  }

  /**
   * Reports whether an escrow's expiry ledger has been reached.
   *
   * @param id - Escrow ID to check.
   * @param currentLedger - Ledger to compare against. When omitted, the latest
   *   ledger is read from the RPC (one extra call).
   * @returns `true` when `currentLedger >= expiryLedger`. An escrow with no
   *   expiry (`expiryLedger` of 0) never expires.
   * @throws {VeriTixError} `EscrowNotFound` when there is no such escrow.
   */
  async isExpired(id: bigint, currentLedger?: number): Promise<boolean> {
    const escrow = (await this.getEscrow(id)) as EscrowRecord | null;
    if (!escrow) {
      throw new VeriTixError(VeriTixErrorCode.EscrowNotFound, `isExpired: escrow ${id} not found`);
    }
    if (escrow.expiryLedger <= 0) {
      return false;
    }
    const now = currentLedger ?? (await this.fetchLatestLedger());
    return now >= escrow.expiryLedger;
  }

  /**
   * Returns the total value currently escrowed by `depositor`.
   *
   * @param depositor - Stellar address to total as depositor.
   * @returns Total escrowed amount in stroops (0n when nothing is escrowed).
   * @throws {InvalidAddressError} when `depositor` is not a valid strkey.
   */
  async getEscrowedValueForDepositor(depositor: string): Promise<bigint> {
    assertValidAddress(depositor, 'depositor');
    const result = await this.read('escrowed_value_for_depositor', [
      addressToScVal(depositor),
    ]);
    if (result === undefined || result === null) return 0n;
    return typeof result === 'bigint' ? result : BigInt(String(result));
  }

  /**
   * Returns aggregate statistics for all escrows.
   *
   * Provides total count, active count, settled count, and total value locked
   * without requiring pagination through individual escrows.
   *
   * @returns EscrowStats with counts and total value.
   */
  async getEscrowStats(): Promise<EscrowStats> {
    // The exposed entrypoint is `escrow_stats()` (#842); `get_escrow_stats` is
    // only an internal contract helper and is not callable from the host.
    const result = await this.read('escrow_stats', []);
    if (typeof result !== 'object' || result === null || Array.isArray(result)) {
      throw new VeriTixError(
        VeriTixErrorCode.SimulationFailed,
        `getEscrowStats: escrow_stats returned an unexpected shape — expected a map, got ${describeValue(result)}`,
      );
    }

    const native = result as Record<string, unknown>;
    const released = this.statsCount(native.released ?? 0, 'released');
    const refunded = this.statsCount(native.refunded ?? 0, 'refunded');
    return {
      total: this.statsCount(native.total, 'total'),
      active: this.statsCount(native.active, 'active'),
      settled: native.settled === undefined ? released + refunded : this.statsCount(native.settled, 'settled'),
      totalValue: this.statsTotalValue(native.total_value),
    };
  }

  /**
   * Reads a single escrow record by ID.
   *
   * @param id - Escrow ID to query.
   * @returns EscrowRecord with full escrow details.
   */
  async getEscrow(id: bigint): Promise<EscrowRecord> {
    const result = await this.read('get_escrow', [bigintToScVal(id, 'u32')]);
    return this.toEscrowRecord(result, id);
  }

  /**
   * Returns the age of an escrow in ledgers.
   *
   * @param id - Escrow ID to query.
   * @returns Ledgers elapsed since the escrow was created.
   */
  async getEscrowAge(id: bigint): Promise<number> {
    const result = await this.read('get_escrow_age', [bigintToScVal(id, 'u32')]);
    return Number(result ?? 0);
  }

  /**
   * Reads several escrows in one RPC round trip.
   *
   * @param ids - Escrow IDs to fetch.
   * @returns One entry per input id, in input order; `null` where no escrow exists.
   * @throws {VeriTixError} with code `BatchTooLarge` above {@link MAX_ESCROW_BATCH_SIZE}.
   */
  async getEscrowsBatch(ids: bigint[]): Promise<(EscrowRecord | null)[]> {
    if (ids.length > MAX_ESCROW_BATCH_SIZE) {
      throw new VeriTixError(
        VeriTixErrorCode.BatchTooLarge,
        `getEscrowsBatch accepts at most ${MAX_ESCROW_BATCH_SIZE} ids, got ${ids.length}`,
      );
    }
    if (ids.length === 0) return [];

    const result = await this.read('get_escrows_batch', [
      xdr.ScVal.scvVec(ids.map((id) => escrowIdToScVal(id))),
    ]);

    if (!Array.isArray(result)) return ids.map(() => null);
    return ids.map((id, i) => {
      const native: unknown = result[i];
      if (!native || typeof native !== 'object') return null;
      return this.toEscrowRecord(native, id);
    });
  }

  // -------------------------------------------------------------------------
  // Write operations
  // -------------------------------------------------------------------------

  /**
   * Transfers the beneficiary rights of an escrow to a new address.
   *
   * Calls the contract entrypoint
   * `transfer_escrow_beneficiary(depositor, escrow_id: u32, new_beneficiary)`:
   * the depositor (taken from the signer) comes first and the escrow id is
   * encoded as `u32` (#843).
   *
   * @param id - Escrow ID to transfer.
   * @param newBeneficiary - New beneficiary Stellar address.
   * @throws {VeriTixError} with code `ReadOnlyClient` when no signer is configured.
   * @throws {VeriTixError} with code `EscrowAlreadySettled` when escrow is released/refunded.
   * @throws {VeriTixError} with code `EscrowDisputed` when escrow has an open dispute.
   */
  async transferBeneficiary(id: bigint, newBeneficiary: string): Promise<TransactionResult> {
    assertValidAddress(newBeneficiary, 'newBeneficiary');
    this.assertSignerConfigured('transferBeneficiary');

    const idScVal = escrowIdToScVal(id);
    const depositor = this.keypair ? this.keypair.publicKey() : this.sourceForWrite();

    try {
      return await this.writeCall('transfer_escrow_beneficiary', [
        addressToScVal(depositor),
        idScVal,
        addressToScVal(newBeneficiary),
      ]);
    } catch (err: unknown) {
      const errStr = this.extractErrorString(err);

      if (errStr.includes('escrow already settled')) {
        throw new VeriTixError(
          VeriTixErrorCode.EscrowAlreadySettled,
          'Cannot transfer beneficiary: escrow has already been settled',
          errStr,
          err,
        );
      }
      if (errStr.includes('dispute')) {
        throw new VeriTixError(
          VeriTixErrorCode.DisputeAlreadyOpen,
          'Cannot transfer beneficiary: escrow has an open dispute',
          errStr,
          err,
        );
      }
      throw err;
    }
  }

  /**
   * Triggers auto-release of an escrow after its deadline has passed.
   *
   * Checks that the expiry ledger has been reached before building the
   * transaction. Throws a typed error naming how many ledgers remain when
   * the deadline has not yet passed.
   *
   * @param id - Escrow ID to auto-release.
   * @param currentLedger - Optional current ledger sequence (queried from RPC if omitted).
   * @throws {VeriTixError} with code `ReadOnlyClient` when no signer is configured.
   * @throws {VeriTixError} with code `EscrowNotExpired` when deadline has not passed.
   * @throws {VeriTixError} with code `RpcUnreachable` when the latest ledger
   *   cannot be fetched, rather than misreporting the remaining ledgers.
   */
  async triggerAutoRelease(id: bigint, currentLedger?: number): Promise<TransactionResult> {
    this.assertSignerConfigured('triggerAutoRelease');
    const idScVal = escrowIdToScVal(id);

    const escrow = await this.getEscrow(id);
    const ledger = currentLedger ?? await this.fetchLatestLedger();
    const ledgersRemaining = escrow.expiryLedger - ledger;

    if (ledgersRemaining > 0) {
      throw new VeriTixError(
        VeriTixErrorCode.EscrowNotExpired,
        `Auto-release not yet available: ${ledgersRemaining} ledger(s) remain until expiry`,
        String(ledgersRemaining),
      );
    }

    // The contract entrypoint is `trigger_auto_release(escrow_id: u32)`; there
    // is no `auto_release` function, so the previous name failed on-chain (#839).
    return await this.writeCall('trigger_auto_release', [idScVal]);
  }

  /**
   * Locks `amount` for `beneficiary` until `expiryLedger`, as the client's signer.
   *
   * Calls contract method:
   * `create_escrow(depositor, beneficiary, token, amount: i128, deadline_ledger: u32) -> u32`
   *
   * Pre-flight checks run in this order, so a bad call fails before anything is
   * sent: a signer must be configured, `amount` must be positive, `expiryLedger`
   * must be after the current ledger (one `getLatestLedger` read), `beneficiary`
   * must be a valid Stellar account, and it must differ from the depositor.
   *
   * @returns The confirmed transaction with the new escrow's `escrowId`.
   * @throws {VeriTixError} `ReadOnlyClient` ("signing keypair required"),
   *   `InvalidAmount`, `InvalidExpiryLedger`, `InvalidAddress` or
   *   `InvalidBeneficiary` for the pre-flight failures above.
   */
  async createEscrow(params: CreateEscrowInput): Promise<CreateEscrowOutcome> {
    const depositor = params.depositor ?? this.keypair?.publicKey();
    if ((!this.keypair && !this.signer) || depositor === undefined) {
      throw new VeriTixError(
        VeriTixErrorCode.ReadOnlyClient,
        'createEscrow: signing keypair required. Pass a Keypair to VeriTixClient (or a depositor with a wallet signer).',
      );
    }
    if (typeof params.amount !== 'bigint' || params.amount <= 0n) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidAmount,
        'createEscrow: amount must be greater than zero',
      );
    }

    const currentLedger = await this.fetchLatestLedger();
    if (!Number.isInteger(params.expiryLedger) || params.expiryLedger <= currentLedger) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidExpiryLedger,
        `createEscrow: expiryLedger must be greater than current ledger (${currentLedger}), got ${String(params.expiryLedger)}`,
      );
    }

    if (!isValidStellarAddress(params.beneficiary)) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidAddress,
        'createEscrow: beneficiary must be a valid Stellar address',
      );
    }
    if (params.beneficiary === depositor) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidBeneficiary,
        'createEscrow: beneficiary must not be the depositor',
      );
    }
    assertValidAddress(depositor, 'depositor');
    const token = params.token ?? this.config.contractId;
    assertValidAddress(token, 'token', { allowContract: true });

    const result = await this.writeCall('create_escrow', [
      addressToScVal(depositor),
      addressToScVal(params.beneficiary),
      addressToScVal(token),
      bigintToScVal(params.amount, 'i128'),
      nativeToScVal(params.expiryLedger, { type: 'u32' }),
    ]);

    const id = result.returnValue;
    return {
      ...result,
      escrowId: id === undefined || id === null ? 0n : typeof id === 'bigint' ? id : BigInt(String(id)),
    };
  }

  /**
   * Creates a ticket-backed escrow for a purchase flow (#777).
   *
   * Calls contract method:
   * `ticket_escrow(buyer, organizer, token, ticket_price: i128, event_ledger: u32, ticket_ref: Bytes) -> u32`
   *
   * @param params - Ticket escrow creation parameters.
   * @returns Escrow ID (bigint).
   */
  async createTicketEscrow(params: TicketEscrowParams): Promise<bigint> {
    this.assertSignerConfigured('createTicketEscrow');
    const buyer = params.buyer ?? (this.keypair ? this.keypair.publicKey() : this.sourceForWrite());
    assertValidAddress(buyer, 'buyer');
    assertValidAddress(params.organizer, 'organizer');
    assertValidAddress(params.token, 'token');

    let eventLedger: number;
    if (params.eventLedger !== undefined) {
      eventLedger = params.eventLedger;
    } else if (params.eventDate !== undefined) {
      const currentLedger = await this.fetchLatestLedger();
      eventLedger = ledgersFromDate(params.eventDate, currentLedger);
    } else {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidInput,
        'createTicketEscrow: either eventLedger or eventDate must be provided',
      );
    }

    const ticketRefBytes =
      typeof params.ticketRef === 'string' ? utf8ToBytes(params.ticketRef) : params.ticketRef;

    const result = await this.writeCall('ticket_escrow', [
      addressToScVal(buyer),
      addressToScVal(params.organizer),
      addressToScVal(params.token),
      bigintToScVal(params.ticketPrice, 'i128'),
      nativeToScVal(eventLedger, { type: 'u32' }),
      xdr.ScVal.scvBytes(ticketRefBytes as Buffer),
    ]);

    if (result.returnValue !== undefined && result.returnValue !== null) {
      return typeof result.returnValue === 'bigint'
        ? result.returnValue
        : BigInt(String(result.returnValue));
    }

    return 0n;
  }

  /**
   * Tops up an existing escrow with additional funds (#776).
   *
   * Calls contract method:
   * `topup_escrow(depositor, escrow_id: u32, amount: i128)`
   *
   * @param id - Escrow ID to top up.
   * @param amount - Amount to add in stroops (> 0).
   * @throws {VeriTixError} with code `InvalidAmount` when amount <= 0.
   * @throws {VeriTixError} with code `ReadOnlyClient` when no signer is configured.
   */
  async topUpEscrow(id: bigint, amount: bigint): Promise<TransactionResult> {
    this.assertSignerConfigured('topUpEscrow');
    if (amount <= 0n) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidAmount,
        'topUpEscrow: amount must be greater than zero',
      );
    }

    const depositor = this.keypair ? this.keypair.publicKey() : this.sourceForWrite();
    return await this.writeCall('topup_escrow', [
      addressToScVal(depositor),
      escrowIdToScVal(id),
      bigintToScVal(amount, 'i128'),
    ]);
  }

  /** Alias for {@link topUpEscrow} for backward compatibility. */
  topupEscrow = this.topUpEscrow.bind(this);

  /**
   * Releases an escrow to its beneficiary (#774).
   *
   * Calls contract method:
   * `release_escrow(caller, escrow_id: u32)`
   *
   * @param id - Escrow ID to release.
   * @throws {VeriTixError} with code `EscrowNotFound` if escrow does not exist.
   * @throws {VeriTixError} with code `EscrowAlreadySettled` if escrow is released or refunded.
   * @throws {VeriTixError} with code `DisputeAlreadyOpen` if escrow has an open dispute.
   * @throws {VeriTixError} with code `ReadOnlyClient` when no signer is configured.
   */
  async releaseEscrow(id: bigint): Promise<TransactionResult> {
    this.assertSignerConfigured('releaseEscrow');

    const escrow = await this.getEscrow(id);
    if (!escrow) {
      throw new VeriTixError(
        VeriTixErrorCode.EscrowNotFound,
        `Escrow ${id} not found in contract storage`,
      );
    }
    if (escrow.released || escrow.refunded) {
      throw new VeriTixError(
        VeriTixErrorCode.EscrowAlreadySettled,
        'Cannot release escrow: escrow has already been settled',
      );
    }

    const caller = this.keypair ? this.keypair.publicKey() : this.sourceForWrite();
    try {
      return await this.writeCall('release_escrow', [
        addressToScVal(caller),
        escrowIdToScVal(id),
      ]);
    } catch (err: unknown) {
      const errStr = this.extractErrorString(err);
      if (errStr.includes('escrow already settled') || errStr.includes('already settled')) {
        throw new VeriTixError(
          VeriTixErrorCode.EscrowAlreadySettled,
          'Cannot release escrow: escrow has already been settled',
          errStr,
          err,
        );
      }
      if (errStr.includes('dispute')) {
        throw new VeriTixError(
          VeriTixErrorCode.DisputeAlreadyOpen,
          'Cannot release escrow: escrow has an open dispute',
          errStr,
          err,
        );
      }
      throw err;
    }
  }

  /**
   * Refunds an escrow back to its depositor (#775).
   *
   * Calls contract method:
   * `refund_escrow(caller, escrow_id: u32)`
   *
   * @param id - Escrow ID to refund.
   * @throws {VeriTixError} with code `EscrowNotFound` if escrow does not exist.
   * @throws {VeriTixError} with code `EscrowAlreadySettled` if escrow is released or refunded.
   * @throws {VeriTixError} with code `DisputeAlreadyOpen` if escrow has an open dispute.
   * @throws {VeriTixError} with code `ReadOnlyClient` when no signer is configured.
   */
  async refundEscrow(id: bigint): Promise<TransactionResult> {
    this.assertSignerConfigured('refundEscrow');

    const escrow = await this.getEscrow(id);
    if (!escrow) {
      throw new VeriTixError(
        VeriTixErrorCode.EscrowNotFound,
        `Escrow ${id} not found in contract storage`,
      );
    }
    if (escrow.released || escrow.refunded) {
      throw new VeriTixError(
        VeriTixErrorCode.EscrowAlreadySettled,
        'Cannot refund escrow: escrow has already been settled',
      );
    }

    const caller = this.keypair ? this.keypair.publicKey() : this.sourceForWrite();
    try {
      return await this.writeCall('refund_escrow', [
        addressToScVal(caller),
        escrowIdToScVal(id),
      ]);
    } catch (err: unknown) {
      const errStr = this.extractErrorString(err);
      if (errStr.includes('escrow already settled') || errStr.includes('already settled')) {
        throw new VeriTixError(
          VeriTixErrorCode.EscrowAlreadySettled,
          'Cannot refund escrow: escrow has already been settled',
          errStr,
          err,
        );
      }
      if (errStr.includes('dispute')) {
        throw new VeriTixError(
          VeriTixErrorCode.DisputeAlreadyOpen,
          'Cannot refund escrow: escrow has an open dispute',
          errStr,
          err,
        );
      }
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Internal helpers
  // -------------------------------------------------------------------------

  /** Normalises one decoded contract record, shared by getEscrow/getEscrowsBatch. */
  private toEscrowRecord(raw: unknown, fallbackId: bigint): EscrowRecord {
    const native = raw as Record<string, unknown>;
    return {
      id: typeof native.id === 'bigint' ? native.id : BigInt(String(native.id ?? fallbackId)),
      depositor: String(native.depositor ?? ''),
      beneficiary: String(native.beneficiary ?? ''),
      amount: typeof native.amount === 'bigint' ? native.amount : BigInt(String(native.amount ?? '0')),
      released: Boolean(native.released),
      refunded: Boolean(native.refunded),
      expiryLedger: Number(native.expiry_ledger ?? native.expiryLedger ?? 0),
      memos: Array.isArray(native.memos) ? native.memos.map(String) : [],
    };
  }

  /** Decodes a required numeric `escrow_stats` field, naming it when malformed. */
  private statsCount(value: unknown, field: string): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'bigint') return Number(value);
    throw new VeriTixError(
      VeriTixErrorCode.SimulationFailed,
      `getEscrowStats: escrow_stats field "${field}" is missing or not a number (got ${describeValue(value)})`,
    );
  }

  /** Decodes the required `total_value` field, naming it when malformed. */
  private statsTotalValue(value: unknown): bigint {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number' && Number.isInteger(value)) return BigInt(value);
    throw new VeriTixError(
      VeriTixErrorCode.SimulationFailed,
      `getEscrowStats: escrow_stats field "total_value" is missing or not an integer (got ${describeValue(value)})`,
    );
  }

  private assertSignerConfigured(action: string): void {
    if (!this.keypair && !this.signer) {
      throw new VeriTixError(
        VeriTixErrorCode.ReadOnlyClient,
        `A Keypair is required for ${action}. Pass it to VeriTixClient.`,
      );
    }
  }

  private async writeCall(method: string, args: xdr.ScVal[]): Promise<TransactionResult> {
    this.assertSignerConfigured('write operations');

    const server = this.server;
    if (!server) {
      throw new VeriTixError(
        VeriTixErrorCode.NotConnected,
        'call connect() before writing to the contract',
      );
    }

    const sourcePubKey = this.keypair ? this.keypair.publicKey() : this.sourceForWrite();
    let sourceAccount: StellarAccount;
    if (typeof server.getAccount === 'function') {
      const acct = await server.getAccount(sourcePubKey);
      sourceAccount = acct as StellarAccount;
    } else {
      sourceAccount = new StellarAccount(sourcePubKey, '0');
    }

    const tx = await buildContractCall(
      sourceAccount,
      this.config.contractId,
      method,
      args,
      this.config.networkPassphrase,
    );

    const { transaction } = await simulateTransaction(server, tx);

    if (this.signer) {
      return await this.submitSigned(transaction);
    }
    if (!isSubmitCapableServer(server)) {
      throw new VeriTixError(
        VeriTixErrorCode.NotConnected,
        'RPC server methods unavailable for transaction submission.',
      );
    }
    return await submitTransaction(server, transaction, this.keypair);
  }

  private sourceForWrite(): string {
    return this.keypair?.publicKey() ?? DUMMY_PUBLIC_KEY;
  }

  private async submitSigned(tx: Transaction): Promise<TransactionResult> {
    const signed = await this.signer!(tx);
    if (!this.server?.sendTransaction || !this.server?.getTransaction) {
      throw new VeriTixError(
        VeriTixErrorCode.NotConnected,
        'RPC server methods unavailable for transaction submission.',
      );
    }
    const sendResponse = await this.server.sendTransaction(signed);
    if (sendResponse.status === 'ERROR') {
      throw new VeriTixError(
        VeriTixErrorCode.TransactionFailed,
        'Transaction submission rejected by the network.',
      );
    }
    const hash = sendResponse.hash ?? toHex(signed.hash());
    const result = await this.server.getTransaction(hash);
    if (result.status === 'SUCCESS') {
      return {
        hash,
        ledger: result.ledger ?? 0,
        successful: true,
      };
    }
    if (result.status === 'FAILED') {
      throw new VeriTixError(VeriTixErrorCode.TransactionFailed, 'Transaction failed on-chain.');
    }
    throw new VeriTixError(
      VeriTixErrorCode.WatchTimeout,
      'Transaction not confirmed after submission.',
    );
  }

  private async fetchLatestLedger(): Promise<number> {
    if (!this.server || typeof this.server.getLatestLedger !== 'function') {
      throw new VeriTixError(
        VeriTixErrorCode.NotConnected,
        'RPC server does not expose getLatestLedger(); pass currentLedger explicitly',
      );
    }
    try {
      const info = await this.server.getLatestLedger();
      return info.sequence;
    } catch (err) {
      throw new VeriTixError(
        VeriTixErrorCode.RpcUnreachable,
        'Failed to fetch the latest ledger sequence',
        (err as Error)?.message,
        err,
      );
    }
  }

  private async read(method: string, args: xdr.ScVal[]): Promise<unknown> {
    if (!this.server) {
      throw new VeriTixError(
        VeriTixErrorCode.NotConnected,
        'call connect() before reading from the contract',
      );
    }
    const tx = await this.buildReadCall(method, args);
    const result = (await this.server.simulateTransaction(tx)) as
      | { result?: { retval?: xdr.ScVal } }
      | undefined;
    const retval = result?.result?.retval;
    if (retval === undefined) {
      throw new VeriTixError(
        VeriTixErrorCode.SimulationFailed,
        `${method} simulation returned no value`,
      );
    }
    const native: unknown = scValToNative(retval);
    return native;
  }

  /** Builds an unsigned read-only call through the shared transaction helper. */
  private buildReadCall(method: string, args: xdr.ScVal[]): Promise<Transaction> {
    return buildContractCall(
      new StellarAccount(DUMMY_PUBLIC_KEY, '0'),
      this.config.contractId,
      method,
      args,
      this.config.networkPassphrase,
    );
  }

  private extractErrorString(err: unknown): string {
    if (typeof err === 'string') return err;
    if (err instanceof Error) return err.message;
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
}

/** Compact, log-safe rendering of a decoded value for error messages. */
function describeValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'object') return Array.isArray(value) ? 'array' : 'object';
  return `${typeof value} ${String(value)}`;
}
