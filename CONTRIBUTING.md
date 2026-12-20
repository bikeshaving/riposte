# Contributing

```sh
bun install
bun bin/riposte.ts --demo    # run from source
bun scripts/dev.ts --demo    # the same, writing the stats log
bun run test                 # node + bun
bun run typecheck
bun run lint -- --fix
bun run build                # the npm package in dist/
bun run compile              # a riposte binary for this machine in build/
bunx libuild compile --all   # binaries for macOS and Linux, arm64 and x64
bun run fixtures             # after adding or removing a file in fixtures/
```

- libuild owns builds, tests, and publishing. `tsconfig.json` is for
  `tsc --noEmit`, editors, and the JSX settings Bun reads when it runs the
  source.
- The suite runs on Node as well as Bun, since the npm package runs on
  either: on Bun when it's installed, and on Node 22.13 or later otherwise.
- Record what a release changes in `CHANGELOG.md` as you go, under the
  version's heading.
- Never point a test or a QA session at a real mailbox. `--demo` and
  `FakeIMAPStore` are an IMAP server in memory, seeded with Ada Lovelace's
  mail from 1843.

The build, the binaries, their archives, and the Homebrew formula come from
[libuild](https://github.com/bikeshaving/libuild). Fixtures reach a build
through `src/fixturefiles.ts`, which `bun run fixtures` writes.

Bun reads a source file's JSX settings from the `tsconfig.json` where it was
started, not the one beside the file
([oven-sh/bun#28605](https://github.com/oven-sh/bun/issues/28605)). To run
the source from anywhere, pass the repository's:

```sh
bun --tsconfig-override /path/to/riposte/tsconfig.json /path/to/riposte/bin/riposte.ts
```

The built package has its JSX compiled, so this is only for the source.

Instrumentation stays out of releases. `scripts/dev.ts` runs riposte from
source with `scripts/stats.ts` watching: it appends key latency, freezes,
memory, and the IMAP counts to `stats.log` in the cache folder, and on
`kill -USR1` records a 15-second CPU profile, on `kill -USR2` a heap
snapshot. `bin/riposte.ts` never imports it.

The screenshots in the README are drawn from the demo by
`bun scripts/screenshots.ts`, from the cells riposte writes, with no screen
capture. `bun scripts/record.ts > riposte.cast` records the demo as an
asciinema cast.

## Layout

- `bin/riposte.ts`: the `riposte` command. Its first line names Bun, which
  is how libuild knows to compile it. `src/main.ts` does the work: the
  account, the demo, setup, or one message from a file. `src/cli.ts` reads
  its arguments and writes `-h`.
- `src/start.tsx`: opens the terminal, mounts the app or onboarding, and
  quits. `openApp` returns a session that tests drive with a `FakeTerminal`
  (`tests/terminal.ts`) and read back as a document.
- `src/app.tsx`: the mailbox: the list, conversations, search, moves and
  undo, sending, and the panes. `src/pager.tsx` draws one conversation,
  `src/compose.tsx` the editor, `src/settings.tsx` the settings page, and
  `src/onboarding.tsx` adding an account.
- `src/keys.tsx`: every action, its default keys, and the rebinding.
- `src/render.tsx`: an email's HTML, sanitized and drawn with TermDOM; quoted
  history folded; find in the message.
- `src/imap.ts`: IMAP through [ImapFlow](https://imapflow.com), pooled, with
  reconnects. `src/store.ts` is the `Store` the app talks to, the SQLite
  cache behind it, drafts, and threading.
- `src/sending.ts`: SMTP, the outbox, the send delay that makes sending
  undoable, and checking an account's server.
- `src/config.ts`: accounts, paths, the keychain, providers, and SQLite
  (Bun's own under Bun, `node:sqlite` under Node).
- `src/people.ts`: contacts from the mail, CardDAV, the system address book,
  and which addresses are yours.
- `src/trust.ts`: whether the sender's domain vouched for an email: DKIM,
  SPF, DMARC, and the route it took.
- `src/links.ts`: where a link really goes, `mailto:`, and unsubscribing.
- `src/message.ts`: parsing an email, and its dates.
- `src/demo.ts`: the demo mailbox and `FakeIMAPStore`, which is
  [hoodiecrow](https://github.com/andris9/hoodiecrow) with the commands
  riposte needs.

The view is a TermDOM document, rendered with
[Crank](https://crank.js.org). TermDOM draws the DOM and CSS into the
terminal, so an email's HTML is laid out as a browser would, and the app's
own styles are CSS beside each component.

## Releasing

1. Set the version in `package.json`, date its section in `CHANGELOG.md`,
   and push a matching `v*` tag.
   `.github/workflows/release.yml` tests, builds the Linux binaries and
   their .debs (`scripts/deb.sh`), attests them, and drafts a GitHub
   release. A tag with a suffix (`v0.1.0-rc.1`) makes a prerelease.
2. On a Mac at that tag, `bun scripts/macos.ts` builds the macOS binaries,
   signs them with your Developer ID, has Apple notarize them, and adds
   them to the draft. It takes a notary profile's name
   (`bikeshaving-notary` if you leave it out).
3. Publish the draft. `.github/workflows/publish.yml` checks that all four
   archives are there: the Linux ones attested by `release.yml` at the tag,
   the macOS ones signed by Bike Shaving's team and notarized. It stages the JavaScript
   package on npm, as npm's trusted publisher for this workflow, where it
   goes live once you run `npm stage approve`, and it updates the Homebrew
   tap with the `TAP_TOKEN` organization secret. A prerelease goes to npm's
   `next` tag and leaves the tap alone.
4. For a release, not a prerelease, rebuild the apt repository from
   [bikeshaving.org](https://github.com/bikeshaving/bikeshaving.org):
   `apt/build.sh`, which checks each .deb's attestation and asks for the
   signing key's passphrase, then `cd apt && npx wrangler deploy`.

`gh attestation verify riposte-0.1.0-linux-x64.tar.gz --repo bikeshaving/riposte`
checks a Linux download against the commit and workflow that built it.

The roadmap, and the reasons behind it, is in [`docs/plan.md`](docs/plan.md).
Problems found in TermDOM along the way are written up in
[`docs/engine-gaps.md`](docs/engine-gaps.md). They are fixed in TermDOM,
not worked around here.
