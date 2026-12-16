/**
 * @module modules/splitter
 * SplitterModule — read surface for on-chain payment-split records
 * (#667, #668).
 *
 * Mirrors `./dispute.ts`'s DisputeModule and `./recurring.ts`'s
 * RecurringModule shape: a small class built around a minimal read-only
 * capability rather than the full client, so it's unit-testable without
 * RPC mocking. Wiring a `readonly splitter = new SplitterModule(...)`
 * property into `VeriTixClient` is a follow-up left for a maintainer,
 * since `client.ts` is shared across several in-flight contributions on
 * this batch.
 */
import type { SplitRecipient, SplitRecord } from '../types';
import { VeriTixError, VeriTixErrorCode } from '../utils/errors';
import * as actions from './splitter-actions';
import { checkRecipients, type RecipientValidationResult } from './splitter-validation';
import type { SplitterInvoker, RevenueSharePreviewEntry } from './splitter-actions';

/** Minimal read capability a `SplitterModule` needs — satisfied by `VeriTixClient`. */
export interface SplitterReader {
  /** Simulates a read-only contract call and returns its decoded native value. */
  simulateRead(method: string, args: unknown[]): Promise<unknown>;
}

function decodeSplitRecipient(raw: unknown): SplitRecipient {
  const r = raw as Record<string, unknown>;
  const address = r.address;
  const shareBps = r.share_bps ?? r.shareBps;
  if (typeof address !== 'string' || typeof shareBps !== 'number') {
    throw new VeriTixError(
      VeriTixErrorCode.InvalidInput,
      'split recipient is missing address or shareBps',
    );
  }
  return { address, shareBps };
}

/**
 * Decodes a raw `scValToNative`-decoded split struct into a typed
 * {@link SplitRecord}, normalizing the contract's snake_case fields to the
 * SDK's camelCase surface — no stubs, all fields fully decoded (#668).
 *
 * @throws {VeriTixError} with code `InvalidInput` if `raw` is not an object,
 *   is missing a required field, or `recipients` isn't a vector.
 */
export function decodeSplitRecord(raw: unknown): SplitRecord {
  if (typeof raw !== 'object' || raw === null) {
    throw new VeriTixError(
      VeriTixErrorCode.InvalidInput,
      'split record is not an object',
    );
  }
  const r = raw as Record<string, unknown>;
  const id = r.id;
  const sender = r.sender;
  const recipientsRaw = r.recipients;
  const totalAmount = r.total_amount ?? r.totalAmount;
  const distributed = r.distributed;
  const cancelled = r.cancelled ?? false;

  if (
    typeof id !== 'bigint' ||
    typeof sender !== 'string' ||
    typeof totalAmount !== 'bigint' ||
    typeof distributed !== 'boolean' ||
    typeof cancelled !== 'boolean'
  ) {
    throw new VeriTixError(
      VeriTixErrorCode.InvalidInput,
      'split record is missing one or more required fields',
    );
  }
  if (!Array.isArray(recipientsRaw)) {
    throw new VeriTixError(
      VeriTixErrorCode.InvalidInput,
      'split record recipients is not a vector',
    );
  }

  return {
    id,
    sender,
    recipients: recipientsRaw.map(decodeSplitRecipient),
    totalAmount,
    distributed,
    cancelled,
  };
}

function notImplemented(method: string, entrypoint: string): VeriTixError {
  return new VeriTixError(
    VeriTixErrorCode.NotImplemented,
    `${method}: the contract has no \`${entrypoint}\` entrypoint yet`,
  );
}

export class SplitterModule {
  constructor(
    private readonly reader: SplitterReader,
    private readonly invoker?: SplitterInvoker
  ) {}

  private requireInvoker(): SplitterInvoker {
    if (!this.invoker) {
      throw new VeriTixError(
        VeriTixErrorCode.NotImplemented,
        'SplitterModule was constructed without a write capability',
      );
    }
    return this.invoker;
  }

  /**
   * Checks a recipient list locally and reports every problem at once.
   *
   * Synchronous and pure: no connection, keypair or RPC call is needed. It
   * returns `{ valid, errors }` instead of throwing, so a form can list all
   * issues. Checked: at least one and at most 20 recipients, valid and unique
   * addresses, whole positive basis-point shares, and a total of exactly
   * 10 000 bps. `createSplit` runs its own throwing guard before sending.
   *
   * @example
   * const { valid, errors } = client.splitter.validateRecipients([
   *   { address, shareBps: 6000 },
   *   { address: other, shareBps: 4000 },
   * ]);
   */
  validateRecipients(recipients: readonly SplitRecipient[]): RecipientValidationResult {
    return checkRecipients(recipients);
  }

  createSplit(sender: string, recipients: SplitRecipient[], totalAmount: bigint): Promise<bigint> {
    return actions.createSplit(this.requireInvoker(), sender, recipients, totalAmount);
  }

  createRevenueSplit(
    sender: string,
    totalAmount: bigint,
    shares: Parameters<typeof actions.createRevenueSplit>[3]
  ): Promise<bigint> {
    return actions.createRevenueSplit(this.requireInvoker(), sender, totalAmount, shares);
  }

  getRevenueSharePreview(recipients: SplitRecipient[], totalAmount: bigint): RevenueSharePreviewEntry[] {
    return actions.getRevenueSharePreview(recipients, totalAmount);
  }

  distribute(caller: string, splitId: bigint): Promise<void> {
    return actions.distribute(this.requireInvoker(), caller, splitId);
  }

  bulkDistribute(
    caller: string,
    splitIds: bigint[]
  ): Promise<{ distributed: bigint[]; failed: { id: bigint; error: string }[] }> {
    return actions.bulkDistribute(this.requireInvoker(), caller, splitIds);
  }

  /**
   * Returns the split for `id`.
   *
   * The contract has no `get_split` entrypoint, so this throws
   * `NotImplemented` rather than issuing a call that always fails (#854).
   *
   * @throws {VeriTixError} `NotImplemented` until the contract exposes `get_split`.
   */
  getSplit(_id: bigint): Promise<SplitRecord | null> {
    return Promise.reject(notImplemented('getSplit', 'get_split'));
  }

  /** Every split initiated by `sender` (#668's listing reads — no stubs). */
  async getSplitsBySender(sender: string): Promise<SplitRecord[]> {
    const raw = await this.reader.simulateRead('get_splits_by_sender', [sender]);
    if (raw === null || raw === undefined) {
      return [];
    }
    if (!Array.isArray(raw)) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidInput,
        'get_splits_by_sender did not return a vector',
      );
    }
    return raw.map(decodeSplitRecord);
  }

  /**
   * Every split naming `recipientAddress` as one of its recipients.
   *
   * @throws {VeriTixError} `NotImplemented` until the contract exposes
   *   `get_splits_by_recipient` (#854).
   */
  getSplitsByRecipient(_recipientAddress: string): Promise<SplitRecord[]> {
    return Promise.reject(notImplemented('getSplitsByRecipient', 'get_splits_by_recipient'));
  }

  /**
   * Every split not yet fully distributed.
   *
   * @throws {VeriTixError} `NotImplemented` until the contract exposes
   *   `get_pending_splits` (#854).
   */
  getPendingSplits(): Promise<SplitRecord[]> {
    return Promise.reject(notImplemented('getPendingSplits', 'get_pending_splits'));
  }
}
