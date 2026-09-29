# Riposte

A Vim-inspired terminal email client that shows HTML mail the way the sender
designed it. Built on [TermDOM](https://termdom.org), which renders a real
DOM and CSS to the terminal, with [Crank](https://crank.js.org) for the
interface and [Revise](https://github.com/bikeshaving/revise) for editing.

Early work. So far there is a viewer; accounts, mailboxes and compose come
next.

## The viewer

```sh
riposte view message.eml          # page through a message
riposte view part.html            # or a bare HTML part
cat message.eml | riposte view    # stdin works too
riposte view --filter < part.html # print and exit
```

Keys: `j`/`k`, counts (`5j`), `gg`/`G`, `Ctrl-d`/`Ctrl-u`, `Space`/`b`,
arrows, `q`.

Mail comes from strangers, so the viewer never runs a message's scripts
and loads nothing remote unless you pass `--remote`. The status line counts
what was blocked. A message's styles are kept inside a shadow root, away
from the client's own interface.

### aerc

In `aerc.conf`:

```ini
[filters]
text/html=riposte view --filter
```

aerc sets `AERC_COLUMNS`, which Riposte uses as the width.

### neomutt

In `~/.mailcap`:

```
text/html; riposte view --filter --charset %{charset}; copiousoutput
```

and in `neomuttrc`: `auto_view text/html`.

## Development

```sh
npm install
npm test            # node, bun and deno
npm run typecheck
npm run lint -- --fix
node src/bin.ts view fixtures/munroe-responsive.html
```

Engine problems found along the way are written up in
[`docs/engine-gaps.md`](./docs/engine-gaps.md). They are fixed in TermDOM,
not worked around here.

## License

MIT
