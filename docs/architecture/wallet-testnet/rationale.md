# Rationale: wallet server on testnet

Platform constraints are in [ground.md](ground.md).

## Problem

A person with no crypto must open a wallet under a username, hold USDC, and pay another username or an external address. A payment happens once or provably not at all, even when the network drops or the caller disappears mid-send.

## Shape

The ledger is the truth for balances and for whether a payment happened. Postgres holds what the ledger cannot: which username owns which address, and which signed transaction belongs to which intent.

1. The server drafts every transaction and accepts back only a signature: `Approval` has no envelope field.
2. One transfer id maps to one signed transaction, stored before it is first submitted.
3. One sender has at most one signed, unfinished transfer, enforced by a partial unique index. That also removes sequence-number races.
4. A final state is written only from ledger evidence. `submit` returns `void`, and `conclude` rejects `Undecided`.
5. `open` and `transfer` are replayable: retry, resume and status are the same call.
6. Classic accounts; the reserve sponsor carries reserves and the fee payer pays fees through fee bumps.

## Synthesis decision

**Base: a server ledger.** The server stores and finishes every transfer, so a payment completes after the caller is gone. Settlement and balances are read from the chain. The Stellar account type is private to the `stellar/` and `Chain` modules.

**Rejected:** a device outbox, where the phone builds and submits and the server only co-signs, because transaction rules would live twice. Contract accounts as the base, because a contract call cannot carry a memo. A staged `prepare`/`submit`/`status` API, because the caller would own the order of three calls for one operation.

**Package boundary.** `exports` has two entries for the app, `"."` and `"./server"`, plus `"./testnet"`, `"./migrate"` and `"./test-database"` for scripts and tests, and every server file is named `*.server.ts`. The root build runs production builds that must reject a server, relative and private import from client code, and one client transport build that must pass. Add no `paths` alias for this package.

## Tradeoffs accepted

- One in-flight payment per sender, in exchange for a no-double-send rule that is trivially true.
- Up to two minutes of pending for a payment that never reaches the network, in exchange for never guessing an outcome.
- The server could misdirect a payment by lying about a username, in exchange for usernames at all. It cannot change the amount.
- Every created wallet keeps its sponsored reserves locked for good. Orchid never closes a wallet to take them back, so an address or username someone was given keeps receiving. The Turnstile check on creation and the rate limits are the only bound on what sign-ups cost the reserve sponsor.

## Decisions

- **Usernames.** `[a-z0-9_]`, 3-20 characters, lowercase and permanent, bound when the wallet is created, in the same transaction that consumes the single-use enrollment challenge and stores the backup, so a creation either binds the name and stores the backup or does neither. The challenge is issued only after the server validates a Cloudflare Turnstile token with Siteverify, so a binding needs a passing check; retrying a creation whose name is already bound to the address needs no new token, and nothing from the check is stored. A name resolves as a recipient only while its wallet is `active`. Restore returns only the name bound to the restored address. Names containing `orchid` and reserved words cannot be bound.
- **Registration.** Open, with no invite or quota.
- **Opening at creation.** The second passkey prompt of creation signs the wallet's opening with its backup, so a new wallet shows its deposit address with no further prompt. The server settles a sealed opening itself, of a new wallet or a recovered one: sealing it queues the work, and the sweep picks up what the queue left unfinished. Either activates the wallet once its account is open on the network, resubmits the transaction while it can still settle, and otherwise clears the attempt without drafting another. A wallet whose opening failed or expired opens again from the home or receive screen. An account already on the network activates without a signature only when its username is already bound to it; otherwise its key signs an opening first.
- **Schema location.** Tables and migrations live in `packages/wallet`; `packages/db` is the driver.
- **External memos.** Required for addresses in the known-exchange registry and for accounts that publish the SEP-29 `config.memo_required` data entry as `1`; other external sends accept an optional text or ID memo. Orchid sends carry none.
- **Unauthenticated reads.** `overview` takes an address without authentication on testnet.
- **Testnet reset.** Tables survive a reset; missing wallets are marked recovered and reopen under the same username.
- **Sponsorship roles.** The reserve sponsor and the fee payer are separate accounts, each configured as an address and a signing key: `RESERVE_SPONSOR_ADDRESS` with `RESERVE_SPONSOR_SECRET`, and `FEE_PAYER_ADDRESS` with `FEE_PAYER_SECRET`. Both the addresses and the keys must differ between the two. Everything written to the ledger or checked on a device names the address, so replacing a key leaves wallets, payment links and approvals as they were. Before signing, the server reads the accounts and refuses unless the fee payer's key reaches its account's low threshold and, when the transaction is sponsored, the reserve sponsor's key reaches its medium threshold.
- **Link cleanup.** Receiving a payment link leaves the link's own account empty, with its master key disabled and two keys that can each merge it into the reserve sponsor: the cleanup signer, configured as `LINK_CLEANUP_SECRET`, and the cleanup fallback, configured only by its public key, `LINK_CLEANUP_FALLBACK_ADDRESS`. Both must differ from each other and from every other key the server holds. The fallback's secret stays offline, outside the application, for merging those accounts if the cleanup signer is lost; it cannot guarantee recovery if that signer is compromised. For local testnet work, `bun run setup` generates both and keeps the fallback's secret in `~/.orchid`, outside the checkout. Each new account ties up four base reserves of the reserve sponsor until it is merged, 2 XLM at a 0.5 XLM base reserve: two for the account and one for each key. Accounts received before the cleanup signer existed tie up three, 1.5 XLM, and trust only the reserve sponsor's own master key, so the server signs their merge with the sponsor's signing key. Keep that master key as the sponsor's signing key until every pending receive has settled and every such account is merged; replacing it earlier leaves those accounts waiting. Likewise, replace the cleanup signer only after the accounts that trust it are merged, or merge them with the fallback. Cleanup merges only the account of a link whose receive settled, never a holder's wallet.
- **Fee bids.** Every fee bump, link cleanups included, bids the 90th percentile of recently paid fees, and a Worker isolate reuses a successful reading for 30 seconds. When the statistics cannot be read, or the RPC reports no newer ledger than the reading being replaced, it bids 1,000 stroops per operation. No bid exceeds `FEE_CEILING_STROOPS_PER_OPERATION` in `wrangler.jsonc`. The bid is chosen once, when the transaction is signed; retries resend that stored transaction and never raise it. A link cleanup is stored the same way and signed again, with a new bid, only after a ledger has closed past its expiry.
- **Channels.** Openings and link receives take their transaction source from eight channel accounts derived from the fee payer's signing key and opened with no balance by the reserve sponsor, which stays the operation source of the sponsorship sandwich. A draft leases one channel in Postgres until the ledger consumes the leased sequence or 30 seconds after the draft expires, so concurrent drafts never share a sequence and a crashed draft frees its channel on its own. `bun run --cwd packages/wallet channels:open` opens any missing channel, and the sandbox payout partner, with the address and secret of both accounts from the environment. Replacing the fee payer's signing key selects new channels and a new partner, so it needs that command first.
- **Payouts.** A payout is an external link claim to the payout partner's deposit address whose stored order also carries the payout destination and the quoted local amount, so drafts, settlement and the sweep are the external claim's. The server only accepts a claim to the partner's address at the partner's current quote in the destination's local currency, and answers the payout's status from the claim's ledger time and the partner. `PAYOUT_PARTNER` in `wrangler.jsonc` selects the partner; `sandbox` is the only one: its deposit account derives from the fee payer's signing key with a sponsored USDC trustline, it quotes 3.75 soles, 4,000 Colombian pesos, 5.40 reais or 18.50 Mexican pesos per USDC, and it completes a payout eight seconds after its claim settles without paying anyone.
