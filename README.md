# Trespass

[![tests](https://github.com/ShivarajNKengannavar/Trespass/actions/workflows/test.yml/badge.svg)](https://github.com/ShivarajNKengannavar/Trespass/actions/workflows/test.yml)

Finds places where one user can read or change another user's data, and proves it. **[Try the live demo.](https://shivarajnkengannavar.github.io/Trespass/)**

## How a bug is found

![A browser walkthrough: signed in as Alice, open the Network tab, change the basket id in the URL from 8 to 1, and the server hands back another user's basket. Trespass automates this.](site/trespass-walkthrough.gif)

Every user's data is reached by an id in the URL (`/basket/8`). Broken access control is when you change that id to someone else's and the server hands their data over without checking it is yours. The walkthrough above shows it by hand; Trespass does it for every id and proves each leak.

Many checks trust the server's reply. Trespass looks at the effect: it sends the request as User B, then signs in as User A and checks whether A's data really changed. A server that answers "403 Forbidden" but makes the change anyway is caught. One that answers "200 OK" and does nothing is not reported.

## What a run looks like

![Trespass scanning a local app: it finds a proven IDOR that leaks another user's email, flags a suspected one, and writes a bounty report.](site/trespass-demo.gif)

    npm start        # the interactive demo, at http://localhost:4890
    npm run demo     # attack the bundled vulnerable shop from the terminal
    npm test

## Use it on your own app

1. Create two unrelated test accounts. Record each one in the browser's Network tab and save as HAR.
2. Write `identities.json`. Tokens come from environment variables, and `private` lists values only User A should see:

       {
         "owner": { "headers": { "authorization": "Bearer ${ALICE_TOKEN}" }, "private": ["alice@example.test"] },
         "other": { "headers": { "authorization": "Bearer ${BOB_TOKEN}" } }
       }

3. Run it:

       node src/cli.js alice.har --other-har bob.har --identities identities.json \
         --target http://localhost:3000 --allow-writes --test-out access.generated.test.mjs

The generated test fails until the holes are closed. Reseed your test data before each run.

## Bug bounty use

A bug bounty program's published scope is your written authorisation. Put it in a scope file (see `examples/scope.example.json`) and Trespass will only run against a host the program lists:

       node src/cli.js alice.har --other-har bob.har --identities identities.json \
         --target https://api.example.com --scope scope.json \
         --report submission.md

`--scope` refuses any target not in the program's `in_scope` (and blocks anything in `out_of_scope`); `--report` writes a Markdown submission for each **proven** finding — curl steps, suggested severity and CVSS, impact and fix — with your tokens left as placeholders. **Suspected** findings are listed to confirm by hand, never auto-written as a report. Use test accounts you registered yourself; never touch a real user's data, even to prove a bug.

## Safety

Only test systems you own or are authorised to test, including permission for automated tools. Without `--allow-writes`, only GET requests are sent (a badly designed GET can still change data). With it, requests really change and delete data: edits are put back where possible, deletes and actions are not. Use throwaway accounts.

HAR files contain live logins. Git ignores them here; do not share them.

## Limits

- Write checks need a JSON GET endpoint that shows the object.
- No GraphQL awareness, single-use CSRF tokens, or token refresh yet.
- Requests that create objects without an ID in the URL are not tested.
- "Suspected" means a person should look: the access may be intended.
- A clean result means none of these checks failed, not that the app is secure.
