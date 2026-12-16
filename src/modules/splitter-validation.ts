/**
 * @module modules/splitter-validation
 * Pure, side-effect-free checks for split recipients (#1110).
 *
 * `SplitterModule.validateRecipients()` returns every problem it finds instead
 * of throwing on the first one, so a UI can show them all and a caller can
 * decide what to do. The write path (`createSplit`) keeps its own throwing
 * guard in `./splitter-actions`.
 */
import type { SplitRecipient } from '../types';
import { isValidStellarAddress } from '../utils/network';

/** Most recipients one split may have. */
export const MAX_SPLIT_RECIPIENTS = 20;

/** Basis points a split's shares must add up to (100%). */
export const TOTAL_SHARE_BPS = 10_000;

/** Outcome of {@link checkRecipients}. `errors` is empty when `valid` is true. */
export interface RecipientValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Checks `recipients` without throwing and without touching the network.
 *
 * Reported problems: no recipients, more than {@link MAX_SPLIT_RECIPIENTS},
 * invalid addresses, duplicate addresses (once per address), shares that are
 * not whole basis points, non-positive shares, and, when every share is a
 * positive whole number, a total other than {@link TOTAL_SHARE_BPS}.
 */
export function checkRecipients(recipients: readonly SplitRecipient[]): RecipientValidationResult {
  const errors: string[] = [];

  if (recipients.length === 0) {
    errors.push('A split requires at least one recipient');
    return { valid: false, errors };
  }
  if (recipients.length > MAX_SPLIT_RECIPIENTS) {
    errors.push(`Too many recipients: ${recipients.length} (maximum ${MAX_SPLIT_RECIPIENTS})`);
  }

  const seen = new Set<string>();
  const reportedDuplicates = new Set<string>();
  let sharesAreValid = true;
  let total = 0;

  recipients.forEach(({ address, shareBps }, index) => {
    if (!isValidStellarAddress(address)) {
      errors.push(`Recipient ${index} has an invalid address: ${String(address)}`);
    }
    if (seen.has(address)) {
      if (!reportedDuplicates.has(address)) {
        reportedDuplicates.add(address);
        errors.push(`Duplicate recipient address: ${String(address)}`);
      }
    } else {
      seen.add(address);
    }

    if (!Number.isInteger(shareBps)) {
      sharesAreValid = false;
      errors.push(`Recipient ${index} share must be a whole number of basis points, got ${String(shareBps)}`);
    } else if (shareBps <= 0) {
      sharesAreValid = false;
      errors.push(`Recipient ${index} has a non-positive share (zero or negative): ${shareBps}`);
    } else {
      total += shareBps;
    }
  });

  if (sharesAreValid && total !== TOTAL_SHARE_BPS) {
    errors.push(`Recipient shares must sum to 10 000 bps (100%), got ${total}`);
  }

  return { valid: errors.length === 0, errors };
}
