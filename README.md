# Scorepress

[Open the audit desk](https://chuanqili77.github.io/scorepress-genlayer/)

Scorepress is a publishing desk for independent baseball score-sheet editors. A correct final score can conceal runs entered in the wrong innings. Scorepress checks the entire inning vector, marks mismatches, and keeps a corrected edition from overwriting the original audit.

## Workflow

1. An editor files the MLB Game ID and the two teams' inning runs. Each wallet can file one issue per game. Use an `X` for an unplayed final home half.
2. Any connected wallet can audit the exact current version. The GenLayer contract independently obtains the final game feed on each validating node. Strict equality covers the normalized team codes and both inning vectors. A match unlocks publication. A mismatch marks the draft for correction and stores both versions of the score.
3. The editor can file a new draft after a conflict. Earlier comparisons remain readable. A verified current draft can be published only by its editor.
4. A reader can inspect any issue and version without a wallet, click a score cell to see the difference, and download finalized published editions as JSON. Use the source and Explorer links in the score tape to verify featured editions.

The contract uses the MLB Stats API final game feed. It checks the source game ID, final status, sequential innings, team abbreviations and run cells. A missing or malformed response causes an execution rejection and leaves the draft available for retry. This independent web observation is what gates publishing.

## Network and development

- Stable Studionet, chain ID 61999
- [Deployment record](evidence/deployment.json)
- [Official GenVM lint](evidence/lint.txt)
- MetaMask or OKX Wallet for production writes. A quoted consensus fee uses test GEN.

```sh
npm ci
npm test
npm run dev
npm run build
GENVM_VERSION=v0.2.16 uvx --from genvm-linter==0.11.0 -- genvm-lint check contracts/scorepress.py
npm run verify:live
```

The contract declares a pinned Python SDK dependency. The app uses the pinned JavaScript SDK. The read-only live verifier checks the chain ID, exact deployed source, source fingerprint, finalized receipts and latest-final state. Scripts under `scripts/` include deployment and a funded, ephemeral contract acceptance run. Run the write acceptance script in a separate working copy to preserve recorded evidence.

Use `VITE_BROWSER_ACCEPTANCE=1 npm run dev` for testing with independent in-memory signers. The production build omits this module. Neither the test signer nor the production wallet path stores private keys in the app.

## Limitations

Scorepress supports games with an explicit Final status and sequential inning lines. Published editions describe the audit-time source and do not update automatically when MLB revises data. The app is independent and does not claim to be MLB's official publication. An editor's wallet establishes control of its own issue. Featured issues have curated receipt links, and user-created issues show the originating session's links when available.

## Live acceptance

- [Script evidence](evidence/script.json) contains the retrieved final-game feed subset, a clean publication, and a same-total mismatch that required a new version. It retains failed publication attempts and final readbacks for both versions.
- [Browser evidence](evidence/browser.json) covers real in-browser signing with two independent ephemeral accounts, an on-chain publication, and a downloaded JSON score sheet. The browser runner forwarded production RPC requests without replacing their results.
- [Initial browser draft](evidence/browser-initial-draft.json) records a real filed draft from the first browser attempt. Its audit was not broadcast after the signer changed.
- Wallet UI checks used controlled EIP-6963 and EIP-1193 providers. Real extension signing and physical mobile devices were outside the recorded run.
