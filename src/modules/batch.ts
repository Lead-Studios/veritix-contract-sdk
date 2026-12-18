import { MAX_BATCH_SIZE } from '../utils/constants';
import { MAX_FREEZE_BATCH_SIZE } from './batch-freeze';
import { VeriTixError, VeriTixErrorCode } from '../utils/errors';

export { MAX_BATCH_SIZE };

import type { TransactionResult } from '../types';

/** Minimal capability `BatchModule` needs — satisfied by `VeriTixClient`. */
export interface BatchClient {
  invoke(method: string, args: unknown[]): Promise<unknown>;
}

export interface BatchMintItem {
  to: string;
  amount: bigint;
}

export type BatchMintEntry = BatchMintItem;

export interface BatchBurnItem {
  from: string;
  amount: bigint;
}

export interface BatchTransferItem {
  address: string;
  amount: bigint;
  memo?: string;
}

export type BatchTransferRecipient = BatchTransferItem;
export type BatchTransferWithMemoRecipient = BatchTransferItem & { memo: string };

/** Batched token operations; every method validates the batch size first. */
export class BatchModule {
  constructor(private readonly client?: BatchClient) {}

  public validateBatchSize(itemsCount: number): boolean {
    if (itemsCount === 0) {
      throw new VeriTixError(VeriTixErrorCode.BatchTooLarge, 'Batch must not be empty');
    }
    if (itemsCount <= 0 || itemsCount > MAX_BATCH_SIZE) {
      throw new VeriTixError(
        VeriTixErrorCode.BatchTooLarge,
        `Batch size must be between 1 and ${MAX_BATCH_SIZE}`,
      );
    }
    return true;
  }

  private call(method: string, items: unknown[]): Promise<TransactionResult> {
    this.validateBatchSize(items.length);
    if (!this.client) {
      throw new VeriTixError(
        VeriTixErrorCode.NotConnected,
        'BatchModule was constructed without a client',
      );
    }
    return this.client.invoke(method, [items]) as Promise<TransactionResult>;
  }

  async mintBatch(items: BatchMintItem[]): Promise<TransactionResult> {
    return this.call('mint_batch', items);
  }

  async burnFromBatch(items: BatchBurnItem[]): Promise<TransactionResult> {
    return this.call('burn_from_batch', items);
  }

  async transferBatch(items: BatchTransferItem[]): Promise<TransactionResult> {
    return this.call('transfer_batch', items);
  }

  async transferBatchWithMemo(items: BatchTransferWithMemoRecipient[]): Promise<TransactionResult> {
    return this.call('transfer_batch_with_memo', items);
  }

  async freezeBatch(addresses: string[]): Promise<TransactionResult> {
    return this.call('freeze_batch', addresses);
  }

  async unfreezeBatch(addresses: string[]): Promise<TransactionResult> {
    if (addresses.length > MAX_FREEZE_BATCH_SIZE) {
      throw new VeriTixError(
        VeriTixErrorCode.BatchTooLarge,
        `unfreezeBatch: at most ${MAX_FREEZE_BATCH_SIZE} addresses, got ${addresses.length}`,
      );
    }
    return this.call('unfreeze_batch', addresses);
  }
}
