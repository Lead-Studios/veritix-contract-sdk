# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

**Versioning policy:**
- **Major** — breaking API change (renamed/removed methods or types)
- **Minor** — new method, module, or non-breaking feature addition
- **Patch** — bug fix, documentation update, or internal refactor with no API change

---

## [Unreleased]

### Added
- `src/utils/polling/` — `PollingService` with a configurable interval, timeout, and abort signal, plus `PollStatus`, `PollStatusResult`, `PollingOptions`, `PollingTimeoutError`, and `PollingAbortedError` types (#602)
- `src/utils/validation/` — `MemoValidationService` validating memo type and 28-byte length, with `MemoValidationOptions`, `MemoValidationResult`, and `MemoTooLongError` (#603)
- `TokenModule.balanceOfBatch(addresses)` — returns balances in input order with one shared read path, validating every address up front and rejecting batches above 100 as `BATCH_TOO_LARGE` (#622)
- `TokenModule.isFrozen(address)` — returns the frozen status from the contract, short-circuiting to `false` for non-holder addresses (such as the contract ID) without an RPC call (#625)
- `AdminModule.enableWhitelist()` and `AdminModule.whitelistAddress(address)` — admin-only calls to the contract's `enable_whitelist` and `add_to_whitelist`, sent as the client's signer and mapped to `AdminUnauthorized` on failure or on a read-only client (#1099, #1100)
- `VeriTixClientExtended` — `withKeypair(keypair)` deriving a new signing client that shares the config (leaving the original unchanged), plus `canSign()` (#618)
- `VeriTixClient.toJSON()` — serialisation that redacts the keypair to `'[REDACTED_KEYPAIR]'` (omitted when read-only) and strips credentials and query strings from the RPC and Horizon URLs (#1122)
- `VeriTixClient.submitSignedTx(signedXdr, options?)` — submits an externally signed transaction envelope against the client's network and waits for confirmation, with typed errors for a malformed envelope, rejection, on-chain failure and timeout (#1121)
- `TokenModule.name()`, `symbol()`, and `decimals()` — simulated reads decoding to `string`/`string`/`number`, cached through `RequestCache` (#620)
- `VeriTixClient.watchTransaction(hash, options?)` — polls RPC for transaction confirmation with a configurable interval and timeout (#614)
- `AdminModule.manualRefund(escrowId, reason)` and `AdminModule.forceRefundEscrow(escrowId, reason?)` — admin refunds through the contract's `force_refund_escrow`, validating the reason and the u32 escrow id before sending and mapping failures to `AdminUnauthorized` (#1103, #1104)
- `VeriTixClient.watchEscrow(id, options?)` — async iterator over escrow state changes, completing once the escrow settles and stopping cleanly when the consumer breaks out (#615)
- `VeriTixClient.getCurrentLedger()` with a 5-second ledger cache and `getContractMetadata()` returning token name, symbol, decimals, and contract version (#612)
- `EscrowModule.createEscrow(params)` — locks funds for a beneficiary through the contract's `create_escrow`, with pre-flight checks for signer, amount, expiry ledger, beneficiary address and beneficiary-is-depositor, returning the transaction result with `escrowId` (#1105)
- `EscrowModule.isExpired(id, currentLedger?)` — whether an escrow's expiry ledger has been reached, reading the latest ledger only when none is supplied and throwing `ESCROW_NOT_FOUND` for a missing escrow (#1106)
- `VeriTixClient.getAccountInfo(address)` — returns `{ address, balance, sequence }`, throwing `ACCOUNT_NOT_FOUND` instead of a zeroed object when the account is missing (#613)
- `VeriTixClient.healthCheck()` — returns `rpcReachable`, `contractFound`, and `latencyMs`, resolving rather than throwing when the network is down (#607)
- `RecurringModule.execute(id)` and `RecurringModule.executeAllDue(payer, nowLedger?)` — execute one due charge through `execute_recurring`, or every due schedule of a payer with per-schedule `executed` / `skipped` / `failed` results (#1113, #1114)
- `VeriTixClient` connection state helpers — `disconnect()`, `isConnected()`, `isReadOnly()`, and `getPublicKey()` returning `null` when no keypair is configured (#608)
- `VeriTixClient.fromEnvironment(env?)` — builds a client from `VERITIX_CONTRACT_ID`, `STELLAR_NETWORK`, `VERITIX_SECRET_KEY` and the optional RPC/passphrase overrides, with typed errors that name the variable and never echo the secret key (#1119)
- `VeriTixClient.setServer(server)` — injects an RPC server shared with the token and escrow modules and marks the client connected (#1118)
- `.nvmrc` to pin Node.js version to 20 for contributors and README badge (#509)
- `SplitterModule.validateRecipients(recipients)` — synchronous, pure check returning `{ valid, errors }` with every problem found (count, addresses, duplicates, share sizes, 10 000 bps total) (#1110)
- `DisputeModule.openDispute(escrowId, resolver, evidence?)` — validates the resolver, the 128-byte UTF-8 evidence limit and that the resolver is not the claimant before raising the dispute as the client's signer (#1109)
- JSDoc `@example` blocks for all read methods in `TokenModule` (#512)
- JSDoc `@example` blocks for all read methods in `EscrowModule` (#513)
- JSDoc `@example` blocks and lifecycle methods in `RecurringModule` (#515)
- `isValidStellarAddress(address)` — validates a Stellar Ed25519 public key (#150)
- `assertValidAddress(address, fieldName)` — throws `VeriTixError(INVALID_ADDRESS)` for invalid addresses (#150)
- `VeriTixClient.watchTransaction(hash, options?)` — polls RPC for transaction confirmation (#154)
- `WatchOptions` type (`intervalMs`, `timeoutMs`) for `watchTransaction` (#154)
- `VeriTixErrorCode.InvalidAddress`, `WatchTimeout`, `TransactionFailed` error codes
- GitHub Actions CI workflow (`.github/workflows/ci.yml`)
- GitHub Actions release workflow (`.github/workflows/release.yml`)
- Type coverage check in CI (`npm run type-coverage`, requires ≥95% typed coverage) (#291)
- `type-coverage` devDependency and `npm run type-coverage` script (#291)
- npm provenance attestations on release (`--provenance` flag, SLSA Level 3 supply-chain security) (#293)
- `id-token: write` permission in release workflow to enable provenance (#293)
- Changelog validation step in CI — fails if `src/` is modified without updating `CHANGELOG.md` (#294)
- GitHub Actions docs deployment workflow (`.github/workflows/docs.yml`) — deploys TypeDoc to GitHub Pages on release (#295)
- `npm run docs:serve` script for local doc preview on http://localhost:8080 (#295)
- API docs published to https://lead-studios.github.io/veritix-contract-sdk/ (#295)
- `TicketPurchaseModule` — ticket checkout with availability validation and receipt retrieval (#52)
- `PurchaseRequest`, `Receipt`, `BillingDetails`, `AddressDetails` types for ticket checkout (#52)
- `TicketAnalyticsModule` — ticket order totals, hourly/daily/weekly/monthly/yearly breakdowns, and CSV/XLS export (#49)
- `TicketOrder`, `TicketPeriod`, `ExportFormat` types for ticket analytics (#49)
- `RevenueAnalyticsModule` — event revenue and profit totals with daily/weekly/monthly/yearly filters (#48)
- `TicketSale`, `RevenuePeriod` types and `TRANSACTION_CHARGE_RATE` constant for revenue analytics (#48)
- `CollaboratorModule` — add, retrieve, update, and remove event collaborators (#46)
- `Collaborator`, `CollaboratorUpdate` types and `MAX_COLLABORATORS_PER_EVENT` constant (#46)

### Fixed
- `BatchModule.freezeBatch`/`unfreezeBatch` — added typed batch freezing/unfreezing with size validation (#425)
- `EscrowModule.triggerAutoRelease` — now pre-flights `auto_release_after_ledger` eligibility before submitting (#426)
- `RecurringModule.executeAllDue` — routes `RECURRING_INTERVAL_NOT_ELAPSED` failures to `skipped[]` instead of `failed[]` (#427)
### Changed
- `VeriTixClient.healthCheck()` — returns `rpcReachable`, `contractFound`, and `latencyMs` for a lightweight RPC/contract health probe (#439)
- `VeriTixClient` constructor now validates `config.contractId` as a Soroban contract ID (#433)
- `TokenModule.transfer` now pre-flights an on-chain balance check and throws `INSUFFICIENT_BALANCE` when the sender lacks funds (#434)

---

## [0.1.0] — 2024-01-01 — Initial scaffold

### Added

#### Client
- `VeriTixClient` — main SDK entry point with typed EventEmitter events
- `connect()` — connects to Soroban RPC with exponential-backoff retries
- `disconnect()` — releases server connection
- `simulate(method, args)` — dry-runs a contract call without spending XLM
- `getCurrentLedger()` — returns current ledger sequence (5 s cache)
- `getContractMetadata()` — returns token name, symbol, decimals, totalSupply
- `isConnected()`, `isReadOnly()` — connection state helpers

#### Modules
- **token** — `balance`, `allowance`, `mint`, `burn`, `transfer`, `approve`, `name`, `symbol`, `decimals`, `totalSupply`
- **escrow** — `createEscrow`, `releaseEscrow`, `refundEscrow`, `getEscrow`
- **dispute** — `openDispute`, `resolveDispute`, `getDispute`
- **splitter** — `createSplit`, `distribute`, `getSplit`
- **recurring** — `setup`, `execute`, `cancel`, `getRecurring`
- **admin** — `setAdmin`, `freeze`, `unfreeze`, `clawback`, `pause`, `unpause`
- **batch** — `mintBatch`, `transferBatch`, `freezeBatch`

#### Types
- `NetworkConfig`, `StellarNetwork`, `ContractMetadata`
- `EscrowRecord`, `TicketEscrowParams`, `BatchSettlementResult`
- `SplitRecord`, `SplitRecipient`, `RevenueSplitParams`
- `DisputeRecord`, `DisputeStatus`
- `RecurringRecord`
- `TransactionResult`, `SimulationResult`, `FeeEstimate`

#### Utilities
- `getTestnetConfig`, `getMainnetConfig`, `getHorizonUrl`
- `TESTNET_PASSPHRASE`, `MAINNET_PASSPHRASE`
- `VeriTixError`, `VeriTixErrorCode`, `parseSorobanError`
- ScVal helpers: `addressToScVal`, `bigintToScVal`, `boolToScVal`, `stringToScVal`, and inverse converters
- XDR struct parsers: `parseEscrowRecord`, `parseSplitRecord`, `parseDisputeRecord`, `parseRecurringRecord`

[Unreleased]: https://github.com/Lead-Studios/veritix-contract-sdk/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Lead-Studios/veritix-contract-sdk/releases/tag/v0.1.0
