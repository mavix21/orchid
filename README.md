<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/orchid-logo-dark.png" />
    <img src="docs/assets/orchid-logo-light.png" alt="Orchid" height="44" />
  </picture>
</p>

<h3 align="center">Dollars that move by link.</h3>

<p align="center">
  Self-custodial USDC wallet on Stellar testnet for Latin America, starting in Peru.<br />
  English &amp; Spanish
</p>

<p align="center">
  <a href="https://orchid-testnet.getorchid.workers.dev"><img src="https://img.shields.io/badge/live_demo-try_it_on_testnet-c11ca6?style=for-the-badge" alt="Live demo on Stellar testnet" /></a>
  <a href="https://youtu.be/DFcZkOj8zEw"><img src="https://img.shields.io/badge/watch-youtube_demo-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="Watch YouTube demo" /></a>
</p>

<p align="center">
  <sub>
    Testnet USDC: <a href="https://stellar.expert/explorer/testnet/asset/USDC-GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"><code>USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5</code></a> ·
    Asset contract: <a href="https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"><code>CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA</code></a>
  </sub>
</p>

<p align="center">
  <img src="docs/assets/core-flow.gif" alt="Orchid core flow in nine steps: Rosa starts on Home with 50 USDC, creates and shares a 20 USDC payment link, Lucia opens it to create a passkey wallet or pick a local wallet, Rosa asks Willow to prepare a 5 dollar payment link, opens Savings so her dollars can earn while they rest, and sees Lucia's 20 USDC payment link settled on Home" width="700" />
</p>

## Try It with Test Dollars

Each link below holds 5 test dollars on Orchid's live demo. They are play money with no real value, so you can try Orchid right away.

1. Open one of the links on your phone or computer. Anyone reading this page can use them, so if a link says it was already used, open the next one.
2. Tap **Receive in Orchid**, pick a username and create a passkey. The 5 dollars arrive in your new account.

- [Payment link 1](https://orchid-testnet.getorchid.workers.dev/r?lang=en#LhU4DmuiiK5gPsy5NRguEq51x)
- [Payment link 2](https://orchid-testnet.getorchid.workers.dev/r?lang=en#KK89Wyk4dBdZwLTV8DenEru74)
- [Payment link 3](https://orchid-testnet.getorchid.workers.dev/r?lang=en#C8v7tCQGCDCM6RJ21hzdMaq6q)
- [Payment link 4](https://orchid-testnet.getorchid.workers.dev/r?lang=en#CEvUs31t363VmbJ7235GfUJjB)
- [Payment link 5](https://orchid-testnet.getorchid.workers.dev/r?lang=en#M29PW8Snbgu5zVjFq1GRUUpDw)

With dollars in your account, try these:

- **Send a payment link.** Tap **Send**, choose **With a payment link** and open the link in another browser.
- **Ask Willow.** On Home, ask Willow for your balance or to prepare a payment link for you.
- **Turn on Savings.** See how your dollars can earn while they rest.

## The Problem

Roughly 4 in 10 adults in Peru have no account at a bank or mobile-money provider: account ownership was 59.3% in 2024 ([World Bank Global Findex](https://data.worldbank.org/indicator/FX.OWN.TOTL.ZS?locations=PE)). At the same time, Latin America and the Caribbean received $170 billion in personal remittances in 2025 ([World Bank](https://data.worldbank.org/indicator/BX.TRF.PWKR.CD.DT?locations=ZJ)). Stablecoins could carry that money cheaply, but the bottleneck is the first payment: before receiving a single dollar, a newcomer must install a wallet, guard a secret phrase, share an address, hold XLM for fees and reserves and add a USDC trustline.

## Our Solution

Orchid lets anyone send USDC as a link in a chat message. The person who opens it needs nothing in advance: a self-custodial wallet secured by a passkey is created on the spot, with fees and reserves paid by Orchid. If they would rather have local money, the same link pays out to the local wallet they already use, such as Yape in Peru. Once inside, **Willow** helps with everyday wallet actions in plain language, and **Savings ("Ahorro")** lets resting dollars earn while staying ready to move back anytime. Every payment becomes a way in for a new user.

## Key Features

- **Payment links that onboard.** A Stellar claimable balance holds the unclaimed funds, and the link code stays in the URL `#fragment`, so the server never sees it. A recipient with no wallet receives straight into a new passkey wallet, with network fees and reserves sponsored. The sender can take the money back at any time; whichever of claim or reclaim lands first wins.
- **Receive in a local wallet.** On the same link, the recipient taps **Local wallet**, picks Yape (Peru), Pix (Brazil), Nequi (Colombia) or Mercado Pago (Mexico), enters a phone number, Pix key or email, reviews the local-currency quote and follows the payout to completion. _On testnet a simulated payout partner receives the funds and nobody is paid; live payouts need a licensed partner._
- **Savings ("Ahorro").** Your dollars earn while they rest, and you can move them back to your wallet balance anytime. Savings stays separate from the dollars you send, and you approve every move with your passkey.
- **Willow, the in-app assistant.** A floating chat on Home that answers in plain words, checks your balance, recent activity and links, flags recipient risks, and prepares transfer, payment link or reclaim proposals with a single **Confirm** — your passkey still signs every transaction on your device.
- **Payment requests.** Share a public `/pay/<id>` link for an exact USDC amount and an optional note. Anyone can pay it with Orchid, creating an account on the spot or signing in to the one they have.
- **Activity in plain language.** Every payment reads in plain language, such as "Paid your request" or "You took the money back". When someone opens a new wallet by claiming your link, your activity welcomes them: "@lucia joined Orchid with your link".
- **Money that doesn't get lost.** Orchid checks every destination before you sign: an outside account that can't receive USDC yet is refused, with the option to send a link instead, and an account that publishes SEP-29 `config.memo_required` needs a memo. An Orchid user who can't hold the asset yet receives it as a claimable balance, which the sender can take back after seven days.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/assets/payment-link-offer.png" alt="Payment link offer showing 20 USDC from @rosa with Receive in Orchid, Local wallet and Another wallet options" width="195" />
      <br />
      <sub><strong>Payment link</strong></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/willow-assistant.png" alt="Willow floating assistant on Home preparing a 5 dollar payment link with a single Confirm button" width="195" />
      <br />
      <sub><strong>Willow assistant</strong></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/assets/savings-ahorro.png" alt="Savings screen showing the flowered piggy bank with Your dollars earn while they rest and Turn on Savings" width="195" />
      <br />
      <sub><strong>Savings ("Ahorro")</strong></sub>
    </td>
  </tr>
</table>

## How It Works

The wallet's design and the platform constraints it relies on are in [docs/architecture](docs/architecture/wallet-testnet/rationale.md).

```mermaid
sequenceDiagram
    actor Sender
    participant Orchid as Orchid server<br/>(reserve sponsor, fee payer)
    participant Stellar as Stellar network
    actor Recipient
    participant Partner as Payout partner<br/>(simulated on testnet)

    Sender->>Sender: Generate link code, derive link key
    Orchid-->>Sender: Draft claimable balance for link key and sender (no link code sent)
    Sender->>Orchid: Approval (passkey-unlocked signature)
    Orchid->>Stellar: Sponsor reserve, fee-bump, submit create
    Sender-->>Recipient: Share "https://…/r#link-code" in any chat
    Recipient->>Recipient: Derive link key from the fragment
    alt Receive in Orchid
        Recipient->>Orchid: Create passkey wallet, approve receive with the link key
        Orchid->>Stellar: Co-sign, fee-bump, submit claim and payment to the new wallet
    else Receive in a local wallet
        Recipient->>Orchid: Pick Yape, Pix, Nequi or Mercado Pago, accept quote, approve receive
        Orchid->>Stellar: Co-sign, fee-bump, submit claim and payment to the partner's deposit address
        Partner-->>Recipient: Pay the local-currency amount
    else Sender takes it back
        Sender->>Orchid: Approve reclaim
        Orchid->>Stellar: Fee-bump, submit the sender's claim of the balance
    end
```

- **Self-custody:** each wallet's signing key derives from a secret phrase that stays on the device. Orchid stores only a backup encrypted with the passkey's PRF output, so only that passkey can restore it.
- **Sponsorship:** Orchid's reserve sponsor carries the reserves of every account, trustline and claimable balance it drafts, and its fee payer pays every network fee through fee bumps. Users never need XLM.
- **Settlement:** the server concludes a payment only from Stellar RPC results, looking up both the fee-bump and the inner hash, and tells an expired transaction apart from one the RPC node cannot show yet.
- **Assistant safety:** Willow can read your wallet and prepare payment proposals, but it never holds signing keys or submits transactions on its own — every action hands off to the normal passkey review on your device.

## On-chain

Orchid deploys no custom Soroban smart contract for payments or payment links: payment links are native Stellar claimable balances, drafted in [asset-envelopes.ts](packages/wallet/src/stellar/asset-envelopes.ts) and [link-receive.ts](packages/wallet/src/stellar/link-receive.ts), and external deposits are read from the transfer events of the USDC and XLM Stellar Asset Contracts. Everything below can be checked on Stellar testnet.

| Item                                   | Testnet address                                                                                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| USDC asset Orchid trusts               | [`USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`](https://stellar.expert/explorer/testnet/asset/USDC-GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5) |
| USDC Stellar Asset Contract (deposits) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA)        |
| XLM Stellar Asset Contract (deposits)  | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC)        |

| Transaction | What it does                                                                                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Create      | The sender moves the amount into a `createClaimableBalance` with two unconditional claimants, the link key and the sender, inside the reserve sponsor's sponsorship sandwich.                                                                                      |
| Receive     | On a channel account, the reserve sponsor opens the link key's account with no balance; the link account adds a USDC trustline for the amount, claims the balance, pays it to the destination, removes the trustline and hands its signing to the reserve sponsor. |
| Clean up    | The reserve sponsor merges the spent link account back into itself.                                                                                                                                                                                                |
| Reclaim     | The sender claims the balance back with `claimClaimableBalance`, with no waiting period.                                                                                                                                                                           |

| Account                | Derived from                      | Role                                                                                                             |
| ---------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Link account           | The link code in the URL fragment | The claimant that receives a link; opened during the receive and merged back into the reserve sponsor afterwards |
| Channel accounts       | `CHANNEL_SECRET`, eight of them   | Transaction source for wallet openings and link receives, leased per opening or link                             |
| Sandbox payout partner | `CHANNEL_SECRET`                  | Deposit address of the simulated payout partner, with a sponsored USDC trustline                                 |

| Testnet transaction                            | Hash                                                                                                                       |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Open a sponsored passkey wallet (0 XLM + USDC) | [`5667ac5e…`](https://stellar.expert/explorer/testnet/tx/5667ac5e62315583d1c143c541d402f50f13be20700f83d83a65261d69c7bbcb) |
| Send a fee-bumped 1 USDC payment               | [`662ace0c…`](https://stellar.expert/explorer/testnet/tx/662ace0c05d47bd402420adeafed4afcc7654b1ad982080d03698222020fd351) |
| Create a 20 USDC payment link                  | [`c790e834…`](https://stellar.expert/explorer/testnet/tx/c790e8349c90d55e7af7a329a28916b039315f69407626e271ef3eec07ac96a6) |
| Receive that 20 USDC link into a new wallet    | [`b12602cc…`](https://stellar.expert/explorer/testnet/tx/b12602ccee229ce615dbcfdff1765c653ec5557ca7b7171b96843be31bb139cb) |
| Clean up the spent link account                | [`692591a9…`](https://stellar.expert/explorer/testnet/tx/692591a9c088601c37cbbaeca9042e1bc8feaac84f4cf88c693925d7925e10e7) |
| Reclaim an unclaimed 0.5 USDC payment link     | [`43352db0…`](https://stellar.expert/explorer/testnet/tx/43352db02e43f5833a38addb4565e9462545ac5a2c92fa921543aa7d5724d594) |

## Tech Stack

| Layer     | Technologies                                                                             |
| --------- | ---------------------------------------------------------------------------------------- |
| On-chain  | Stellar classic accounts, claimable balances, sponsored reserves, fee bumps, Circle USDC |
| Network   | Stellar RPC, Horizon, Stellar SDK                                                        |
| Identity  | WebAuthn passkeys with the PRF extension, Cloudflare Turnstile                           |
| Assistant | Willow on Vercel AI SDK &amp; Vercel AI Gateway, read-only MCP                           |
| App       | TanStack Start, React, Tailwind CSS, shadcn, Base UI, Paraglide (English and Spanish)    |
| Backend   | Effect, Drizzle, Postgres, Cloudflare Workers, Hyperdrive, Queues, Cron Triggers         |
| Tooling   | Bun, Turborepo, Oxlint, Oxfmt, Vitest, Playwright                                        |

## Quickstart

Prerequisites: Bun, Node.js 22.12+ and Docker running.

1. **Set up:** `bun run setup`
2. **Run:** `bun run dev`
3. **Open:** [localhost:3000](http://localhost:3000)

Setup installs dependencies, starts the local Postgres container `orchid-postgres` on port `55432`, applies migrations and configures the gitignored `apps/web/.dev.vars`. It is safe to rerun: it keeps existing values and reuses the main checkout's config in a worktree.

Setup also creates the testnet reserve sponsor and fee payer, funds both with Friendbot, prints their public keys and opens the channel accounts and the simulated payout partner. It generates the secret the channels derive from, the link cleanup signer and its fallback, and keeps the fallback's secret in `~/.orchid`, outside the app. A testnet reset wipes these accounts; rerun setup to fund and open them again.

### Willow (payments assistant)

Willow runs on Vercel AI Gateway:

- `AI_GATEWAY_API_KEY` in `apps/web/.dev.vars` is a required Worker secret. It runs `openai/gpt-5-mini` through [Vercel AI Gateway](https://vercel.com/docs/ai-gateway), or the `provider/model` slug set in `AI_GATEWAY_MODEL`.

### Browser tests

With Docker installed:

```sh
bun run setup --e2e
bun run --cwd apps/web test:e2e
```

Playwright runs against Chromium with a virtual passkey authenticator, Stellar testnet and a disposable Postgres container.

## Challenges and Accomplishments

- **The link code never reaches the server.** The link code lives only in the URL fragment and on the devices. Browser tests assert that no request and no stored value ever contains it.
- **Passkeys inside chat apps.** The in-app browsers of WhatsApp, Instagram, Facebook and TikTok cannot use passkeys, which is exactly where links get opened. Orchid detects them and hands the user off to their own browser before any passkey prompt.
- **Honest settlement on Stellar.** Deciding that a transaction expired is unsafe when an RPC node lags or no longer holds the history. Settlement only reports expiry when the sender's account, read no earlier than the node's latest ledger, has not used the transaction's sequence number, the node still holds the history from when the transaction was drafted, and a ledger has closed after its time bounds.
- **Deposits from anywhere.** USDC or XLM sent from an exchange or another wallet is read from the transfer events of each asset's contract on Stellar RPC, with a stored cursor that survives restarts.
- **An assistant that never holds keys.** Willow runs as a floating chat on Home with access to wallet reads and risk checks, but every payment, link or reclaim it proposes opens the standard passkey confirmation on the device.
- **Real end-to-end coverage.** The whole app runs in Playwright tests against Stellar testnet, including passkey enrollment, sending, payment requests, Willow proposals and claiming a link.

## What's Next

- [x] Passkey wallets with sponsored fees and reserves on Stellar testnet
- [x] Payment links backed by Stellar claimable balances, with reclaim at any time
- [x] Payment requests payable with Orchid
- [x] Local wallet payouts through a simulated payout partner
- [x] Willow, the in-app assistant for balances, activity and payment proposals
- [x] Savings ("Ahorro") opt-in setup with passkey approval on testnet
- [ ] Savings ("Ahorro") deposits and withdrawals
- [ ] Tokenized stocks
- [ ] Licensed payout partners, starting with Yape in Peru
- [ ] Payment requests payable from other Stellar wallets
- [ ] Mainnet launch

## The Team

| Name             | Role                            | GitHub                                 |
| ---------------- | ------------------------------- | -------------------------------------- |
| Marcelo Vizcarra | Founder and Full-Stack Engineer | [@mavix21](https://github.com/mavix21) |

Licensed under the [Apache License 2.0](LICENSE).
