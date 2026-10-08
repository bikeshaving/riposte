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

The keys follow Gmail's, with `h`/`j`/`k`/`l` for moving around. `?` shows
them all.

In the mailbox: `j`/`k` to move, `Ctrl+D`/`Ctrl+U` for half a page,
`Ctrl+E`/`Ctrl+Y` to scroll a line, `l`, `Enter` or `o` to open, `c` to write,
`r`/`a`/`f` to reply, reply all and forward, `e` to archive, `#` to delete,
`!` for spam, `v` to move to a folder, `U`/`I` to mark unread or read, `z` to
undo, `R` to check for new mail now, `/` to filter and `q` to quit. `/` filters the loaded messages as you
type; Enter then searches the server. On Gmail that is a Gmail search of All
Mail, so `from:`, `has:attachment` and the rest work. `Esc` goes back to the
folder.

The mouse works too: click an email to select it, double-click to open it,
click a folder to open it, and click the folder name in the title bar to show
or hide the folders (in a message, it goes back to the list).

The list reads left to right through time: the date is on the right edge,
and the calendar opens next to it. An invitation shows when its event is
instead of when it arrived (`→ 21:00` today, `→ Sat` this week, `→ 14 Oct`
later), in blue, with a mark for your answer: `✓` yes, `✗` no, `?` maybe,
`●` not answered yet. Canceled ones are struck through.

`h` and `l` move through one row of columns: folders ← list → message →
calendar. `l` on an email opens it, and `l` in an email opens the calendar
beside it: upcoming events from invitations in your mail, by day, starting
at this email's event when it's an invitation. `j`/`k` choose an event, and
the message beside it shows that event's invitation. `iy`, `in` and `im`
answer it. `h` or `Enter` go back to the message with the calendar still
open, `Esc` closes the calendar, and `h` from the message goes back to the
list, where the selection is on the last invitation you looked at. Over
IMAP, riposte looks through the newest 300 emails in the Inbox, once at
startup and again on `R`.

The folders, with unread counts, stay hidden until you press `h` or `g`.
There, `j`/`k` pick a folder, `l`, `Enter`, `g` or `Esc` go back to the list,
and `i`/`s`/`d`/`t`/`a`/`!` jump to Inbox, Starred, Drafts, Sent, All Mail and
Spam, so
`g i` works as in Gmail. `/` there goes to any folder by name. `:` opens a command line for the rest.

In a message: `j`/`k` or `Ctrl+E`/`Ctrl+Y` scroll, `Space` pages,
`Ctrl+D`/`Ctrl+U` move half a page, `n`/`p` go to the next or
previous message, `Tab` moves between links, `Enter` opens the focused one, and `h`, `u`, `Esc` or
`q` go back.

Attachments are listed under the headers with their sizes. `A` moves into
the list: `j`/`k` choose, `o` or `Enter` opens one in its app, `s` saves it
to Downloads (never over a file already there), and `Esc` goes back. Files
are marked as downloaded, so macOS checks them as it does browser downloads,
and riposte won't open programs or scripts, only save them. Images that are
part of the email's design aren't listed.

An email with a calendar invitation shows a card under the headers: when
(in your time zone, and in the event's own when it differs), what, where and
who else is invited. `iy`, `in` and `im` answer yes, no or maybe by sending
the organizer the standard reply, which their calendar understands; no
calendar access is needed. `ic` opens the event in your calendar app.
Cancellations and other people's answers get the same card.

`t` switches between HTML and plain text, here or in the list. riposte
remembers the choice for every email, including next time; the title bar says
"plain text" while it's on. `/` finds text in the message; while a search is showing, `n`/`N` go to the
next or previous match and `Esc` ends the search.

Writing: the editor takes the full width. The recipients and subject sit on
one line until you move into them (`Shift+Tab`, or click the line); `Tab`
moves through From, To, Cc and Subject and back to the body. `Ctrl+S` sends
(`Ctrl+Enter` too, in terminals that report it; Terminal.app doesn't), `Esc`
closes and keeps the draft, `Ctrl+P` switches between the editor and a
preview, and `Ctrl+Z`/`Ctrl+Y` undo and redo. In To and Cc, riposte suggests
people from your mail as you type: those you've written to first, then
those who've written to you, newest first; mailing lists and automated
senders are left out. `Ctrl+N`/`Ctrl+P` (or the arrows) choose, `Tab` or
`Enter` takes one, and `Esc` hides them. In a reply, the quoted
original is folded under one line; `Ctrl+O` (or a click) shows or folds it,
and it's sent in full either way. The title bar shows the draft's subject
and when it was last saved. The body is Markdown;
it goes out as `multipart/alternative`, with the Markdown as the plain-text
part and its rendering as the HTML part.

## Getting started

Run `riposte`. If no account is set up, it walks you through adding one:
your address, your name, and an app password (Gmail and iCloud need one,
not your normal password; riposte shows where to create it and Ctrl-O opens
the page). It signs in to check, stores the password in your system
keychain (macOS Keychain, or Secret Service on Linux), saves the settings,
and opens your inbox. `riposte setup` runs it again.

## Settings

`~/.config/riposte/config.json`:

```json
{
  "from": "Ada Lovelace <ada@example.com>",
  "imap": {
    "host": "imap.gmail.com",
    "user": "ada@example.com",
    "passwordCommand": "security find-generic-password -s riposte -w"
  },
  "smtp": {
    "host": "smtp.gmail.com",
    "port": 465,
    "secure": true,
    "user": "ada@example.com",
    "passwordCommand": "security find-generic-password -s riposte -w"
  },
  "bindings": {"mailbox": {"<C-n>": "down"}, "message": {}}
}
```

With `imap` set, `riposte` opens that account; without it, it opens a
Maildir (`maildir`, default `~/Mail`). IMAP uses port 993 over TLS unless
you say otherwise.

The password is never stored in the file. `passwordCommand` is run when
riposte connects, and its output is the password. On macOS you can keep it
in the Keychain:

```sh
security add-generic-password -a ada@example.com -s riposte -w
```

Gmail, iCloud and Yahoo need an app password (with two-step verification
on), not your normal one. Hosts: Gmail `imap.gmail.com` / `smtp.gmail.com`,
iCloud `imap.mail.me.com` / `smtp.mail.me.com` (port 587), Fastmail
`imap.fastmail.com` / `smtp.fastmail.com`.

New mail shows up on its own.

## Reading one message

```sh
riposte message.eml     # a saved message
riposte part.html       # or an HTML file
```

Keys: `j`/`k` to scroll, `Space`/`PageUp`/`PageDown`, `Home`/`End`, arrows,
`q` to quit.

Mail comes from strangers, so Riposte never runs a message's scripts and
loads nothing remote unless you pass `--remote`. The status line counts
what was blocked. A message's styles are kept inside a shadow root, away
from the client's own interface.

## Development

```sh
npm install
npm start -- --demo # run from source (needs Bun, for JSX)
npm test            # on Bun
npm run test:node   # on Node, before publishing to npm
npm run typecheck
npm run lint -- --fix
bun bin/riposte.ts fixtures/munroe-responsive.html
```

The plan, and the reasons behind it, is in [`docs/plan.md`](./docs/plan.md).
Engine problems found along the way are written up in
[`docs/engine-gaps.md`](./docs/engine-gaps.md). They are fixed in TermDOM,
not worked around here.

## License

MIT
