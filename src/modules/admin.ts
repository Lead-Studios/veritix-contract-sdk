import type { TransactionResult } from '../types';
import { VeriTixError, VeriTixErrorCode } from '../utils/errors';
import { assertValidAddress } from '../utils/network';

/** Minimal capability `AdminModule` needs — satisfied by `VeriTixClient`. */
export interface AdminClient {
  simulate(method: string, args: unknown[]): Promise<unknown>;
  invoke(method: string, args: unknown[]): Promise<unknown>;
  /** The signer's public key, or `null` on a read-only client. */
  getPublicKey?(): string | null;
}

/**
 * Normalises any failure from an admin call to a typed
 * {@link VeriTixErrorCode.AdminUnauthorized} error, so callers can branch on
 * the code instead of parsing messages. On-chain authorization is still the
 * source of truth; this only gives the local failure a stable shape.
 */
function adminError(action: string, err: unknown): VeriTixError {
  if (err instanceof VeriTixError && err.code === VeriTixErrorCode.AdminUnauthorized) {
    return err;
  }
  const raw = err instanceof Error ? err.message : String(err);
  return new VeriTixError(
    VeriTixErrorCode.AdminUnauthorized,
    `AdminModule.${action}: caller is not authorized admin (${raw})`,
    raw,
    err,
  );
}

/**
 * Admin operations, each invoking the contract through `client.invoke()`
 * (reads go through `client.simulate()`).
 *
 * Authorization is enforced on-chain; every failure is mapped to
 * {@link VeriTixErrorCode.AdminUnauthorized} rather than a plain `Error`, and
 * no method fabricates local state (#832).
 */
export class AdminModule {
  constructor(private readonly client: AdminClient) {}

  /**
   * Asserts that `callerAddress` is the configured signer, throwing a typed
   * `AdminUnauthorized` otherwise. Kept as an explicit local guard; the
   * contract remains the final authority.
   */
  assertAdmin(callerAddress: string): void {
    const signer = this.client.getPublicKey?.() ?? null;
    if (!signer || signer !== callerAddress) {
      throw new VeriTixError(
        VeriTixErrorCode.AdminUnauthorized,
        'Caller is not authorized admin',
      );
    }
  }

  private async invokeAdmin(method: string, args: unknown[]): Promise<TransactionResult> {
    try {
      return (await this.client.invoke(method, args)) as TransactionResult;
    } catch (err) {
      throw adminError(method, err);
    }
  }

  async proposeAdmin(newAdmin: string): Promise<TransactionResult> {
    assertValidAddress(newAdmin, 'newAdmin');
    return this.invokeAdmin('propose_admin', [newAdmin]);
  }

  /**
   * @throws {VeriTixError} `AdminUnauthorized` for any failed call, including
   *   one made from a read-only client.
   */
  async acceptAdmin(newAdmin: string): Promise<TransactionResult> {
    assertValidAddress(newAdmin, 'newAdmin');
    return this.invokeAdmin('accept_admin', [newAdmin]);
  }

  /**
   * The proposed successor admin, or `null` when no rotation is pending. A read,
   * so it needs no signer.
   *
   * @throws {VeriTixError} `AdminUnauthorized` when the read itself fails.
   */
  async getPendingAdmin(): Promise<string | null> {
    try {
      const raw = await this.client.simulate('get_pending_admin', []);
      return typeof raw === 'string' && raw.length > 0 ? raw : null;
    } catch (err) {
      throw adminError('getPendingAdmin', err);
    }
  }

  /**
   * The configured signer's address, which the contract's admin-only
   * entrypoints take as their first argument.
   *
   * @throws {VeriTixError} `AdminUnauthorized` on a read-only client.
   */
  private requireSigner(action: string): string {
    const signer = this.client.getPublicKey?.() ?? null;
    if (!signer) {
      throw new VeriTixError(
        VeriTixErrorCode.AdminUnauthorized,
        `AdminModule.${action}: a signing keypair is required`,
      );
    }
    return signer;
  }

  /**
   * Turns the transfer whitelist on. Admin-only: calls the contract's
   * `enable_whitelist(admin_addr)` as the client's signer. While it is on,
   * only whitelisted addresses can receive tokens; add them with
   * {@link AdminModule.whitelistAddress}.
   *
   * @throws {VeriTixError} `AdminUnauthorized` on a read-only client or when
   *   the contract rejects the caller.
   */
  async enableWhitelist(): Promise<TransactionResult> {
    return this.invokeAdmin('enable_whitelist', [this.requireSigner('enableWhitelist')]);
  }

  /**
   * Adds `address` to the transfer whitelist. Admin-only: calls the contract's
   * `add_to_whitelist(admin_addr, account)` as the client's signer.
   *
   * @throws {VeriTixError} `InvalidAddress` for a malformed `address`, and
   *   `AdminUnauthorized` on a read-only client or when the contract rejects
   *   the caller.
   */
  async whitelistAddress(address: string): Promise<TransactionResult> {
    assertValidAddress(address, 'address');
    return this.invokeAdmin('add_to_whitelist', [this.requireSigner('whitelistAddress'), address]);
  }

  async freeze(address: string): Promise<TransactionResult> {
    assertValidAddress(address, 'address');
    return this.invokeAdmin('freeze', [address]);
  }

  async unfreeze(address: string): Promise<TransactionResult> {
    assertValidAddress(address, 'address');
    return this.invokeAdmin('unfreeze', [address]);
  }

  async clawback(from: string, amount: bigint): Promise<TransactionResult> {
    assertValidAddress(from, 'from');
    return this.invokeAdmin('clawback', [from, amount]);
  }

  async pause(): Promise<TransactionResult> {
    return this.invokeAdmin('pause', []);
  }

  async unpause(): Promise<TransactionResult> {
    return this.invokeAdmin('unpause', []);
  }

  /**
   * Admin refund of `escrowId` with a reason, sent as the contract's
   * `force_refund_escrow(escrow_id, reason)`. Same call as
   * {@link AdminModule.forceRefundEscrow}; `reason` is required here so a
   * refund is never issued without a recorded cause.
   *
   * @throws {VeriTixError} `InvalidInput` for a blank `reason` or an
   *   `escrowId` outside the u32 range, and `AdminUnauthorized` on a
   *   read-only client or when the contract rejects the caller.
   */
  async manualRefund(escrowId: bigint, reason: string): Promise<TransactionResult> {
    return this.refundEscrow('manualRefund', escrowId, reason);
  }

  /**
   * Admin force refund of `escrowId`, sent as the contract's
   * `force_refund_escrow(escrow_id, reason)`. `reason` defaults to
   * `'admin force refund'`.
   *
   * @throws {VeriTixError} `InvalidInput` for a blank `reason` or an
   *   `escrowId` outside the u32 range, and `AdminUnauthorized` on a
   *   read-only client or when the contract rejects the caller.
   */
  async forceRefundEscrow(
    escrowId: bigint,
    reason = 'admin force refund',
  ): Promise<TransactionResult> {
    return this.refundEscrow('forceRefundEscrow', escrowId, reason);
  }

  /** Shared validation for the two refund entry points; runs before any call is made. */
  private async refundEscrow(
    action: string,
    escrowId: bigint,
    reason: string,
  ): Promise<TransactionResult> {
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidInput,
        `AdminModule.${action}: a non-empty reason is required`,
      );
    }
    if (typeof escrowId !== 'bigint' || escrowId < 0n || escrowId > 0xffff_ffffn) {
      throw new VeriTixError(
        VeriTixErrorCode.InvalidInput,
        `AdminModule.${action}: escrow id ${String(escrowId)} is out of range for u32`,
      );
    }
    return this.invokeAdmin('force_refund_escrow', [escrowId, reason.trim()]);
  }
}
