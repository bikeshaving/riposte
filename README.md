# Riposte

A Vim-inspired terminal email client that shows HTML mail the way the sender
designed it. Built on [TermDOM](https://termdom.org), which renders a real
DOM and CSS to the terminal, with [Crank](https://crank.js.org) for the
interface and [Revise](https://github.com/bikeshaving/revise) for editing.

Early work. It reads local mail (a Maildir or a folder of `.eml` files),
composes in Markdown and sends over SMTP. IMAP comes next.

```sh
riposte --demo      # a sample mailbox in a temporary folder
riposte ~/Mail      # your own Maildir
```

In the mailbox: `j`/`k`, counts, `gg`/`G`, `Enter` to open, `c` to write,
`r` to reply, `gt`/`gT` to change folders, `/` to filter, `:q` to quit.

Writing: you start in insert mode. `Esc` goes to normal mode, where `i`
edits again, `p` toggles the preview, `u` and `Ctrl-r` undo and redo,
`:send` sends, `:w` saves a draft and `:q!` discards. The body is Markdown;
it goes out as `multipart/alternative`, with the Markdown as the plain-text
part and its rendering as the HTML part.

## Settings

`~/.config/riposte/config.json`:

```json
{
  "from": "Ada Lovelace <ada@example.com>",
  "maildir": "~/Mail",
  "smtp": {
    "host": "smtp.example.com",
    "port": 587,
    "user": "ada@example.com",
    "passwordCommand": "security find-generic-password -s riposte -w"
  },
  "bindings": {"mailbox": {"<C-j>": "down"}, "message": {}}
}
```

The password is never stored in the file. `passwordCommand` is run each
time mail is sent, and its output is the password.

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
