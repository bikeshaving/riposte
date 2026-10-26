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

![Ada Lovelace's inbox in the demo, one row per conversation](docs/screenshots/inbox.svg)

![A newsletter from the demo with its product pictures drawn in half blocks](docs/screenshots/newsletter.svg)

The keys follow Gmail's, with `h`/`j`/`k`/`l` for moving around. `?` shows
them all.

In the mailbox: `j`/`k` to move, `Ctrl+D`/`Ctrl+U` for half a page,
`Ctrl+E`/`Ctrl+Y` to scroll a line, `l`, `Enter` or `o` to open, `c` to write,
`r`/`a`/`f` to reply, reply all and forward (a message you've started replying to shows a red Draft by the sender, and replying opens that draft), `e` to archive, `d` (or `#`) to delete after a y/n check,
`!` for spam, `v` to move to a folder, `U`/`I` to mark unread or read, `z` to
undo, `R` or `Ctrl+R` to check for new mail now (in a message too), `/` to search and `q` to quit. `/` filters the loaded messages as you
type, highlighting the matching words, and when you pause it asks the server
too and adds what it finds to the same list. On Gmail that is a Gmail search
of All Mail, so `from:`, `has:attachment` and the rest work; results from
another folder are labeled with it. Enter closes the prompt and keeps the
results; one `Esc` clears the search and goes back to where you were.

Mail is grouped into conversations, Gmail-style: one row per conversation,
with who took part ("Babbage, me (4)") and the date of the newest email,
counting your replies from Sent. Replies are matched by `In-Reply-To` and
`References`, and on Gmail by Gmail's own thread ID, so a reply to something
you sent always lands in that conversation. Archive, delete, spam, move and
read/unread act on every email of the conversation in that folder.

An open conversation is one page, newest email first. Unread emails start
open and the rest are one line each; `Enter` or a click on a line opens or
folds it. The From, To, Date and Subject block at the top never moves: it
shows whichever email you're on, as you scroll, Tab or step with `J`/`K`.
Quoted history at the end of an email (Gmail, Outlook, Apple Mail, iOS Mail,
Thunderbird and plain-text `>` quotes) is folded behind "··· show quoted
text"; replies written between the quotes, and forwards, stay as they are.

Drag with the mouse to select text, and `Ctrl+C` copies it; the selection
stays, so `Ctrl+C` with nothing selected still quits, and `Ctrl+Q` always
does. riposte copies with `pbcopy` (or `wl-copy`, `xclip` or `xsel` on
Linux), and over SSH it asks the terminal to copy, which needs a terminal
that supports OSC 52.

The mouse works too: click an email to select it, double-click to open it,
click a folder to open it, and click the folder name in the title bar to show
or hide the folders (in a message, it goes back to the list).

The folders, with unread counts, stay hidden until you press `h` or `g`.
There, `j`/`k` pick a folder, `l`, `Enter`, `g` or `Esc` go back to the list,
and `i`/`s`/`d`/`t`/`a`/`!` jump to Inbox, Starred, Drafts, Sent, All Mail and
Spam, so
`g i` works as in Gmail. `/` there goes to any folder by name. `:` opens a command line for the rest.

In a message: `j`/`k` or `Ctrl+E`/`Ctrl+Y` scroll, `Space` pages,
`Ctrl+D`/`Ctrl+U` move half a page, `n`/`p` go to the next or
previous conversation in the list, `J`/`K` to the next or previous email
in the conversation, `Tab` moves between links, emails and folded quotes, `Enter` opens the focused one, and `h`, `u`, `Esc` or
`q` go back.

The status line shows where the focused link goes, and riposte asks before
opening it. When a link passes through a known redirect (Google, Outlook
Safe Links and others that carry the address in the link), the real
destination is shown first. riposte warns when the link's text names one
site but the link goes to another, and when an address uses international
characters that can imitate another name (`аpple.com` with a Cyrillic а).

Attachments are listed under the headers with their sizes. `A` moves into
the list: `j`/`k` choose, `o` or `Enter` opens one in its app, `s` saves it
to Downloads (never over a file already there), and `Esc` goes back. Files
are marked as downloaded, so macOS checks them as it does browser downloads,
and riposte won't open programs or scripts, only save them. Images that are
part of the email's design aren't listed.

A mark after the sender shows whether their domain vouched for the email:
a green `✓`, a yellow `?` when it's unclear, or a red `✗` when the checks
failed. Click it or press `gc` to see the checks in the status bar: `SPF
pass · DKIM pass (example.com, matches From) · DMARC pass`. They're read
from your provider's own
`Authentication-Results` header (Gmail's or iCloud's), never from one the
sender could have added. `gh` shows every header, grouped; `gr` the
delivery route, one server per line with the delay at each; `gm` the
message's parts; and `gs` its source. `Esc` goes back to the message.

`t` switches between HTML and plain text. In the list it sets the choice for
all mail, and riposte remembers it; in a message it switches that email
only, until you leave it. The title bar says "plain text" while it's on. Mail with no plain text version gets one made from its HTML. `/` finds text in the message; while a search is showing, `n`/`N` go to the
next or previous match and `Esc` ends the search.

Writing: the editor takes the full width. The recipients and subject sit on
one line until you move into them (`Shift+Tab`, or click the line); `Tab`
moves through From, To, Cc and Subject and back to the body. `Ctrl+S` sends
(`Ctrl+Enter` too, in terminals that report it; Terminal.app doesn't) after
10 seconds, and `z` in that time brings the email back to the editor. Quitting
sends anything still waiting, and an email left waiting by a crash is sent the
next time riposte starts. `Esc`
closes and keeps the draft, `Ctrl+P` switches between the editor and a
preview, and `Ctrl+Z`/`Ctrl+Y` undo and redo. In a list, `Enter` starts the
next item (a new unchecked box after a task, the next number after a
numbered item), `Enter` on an empty item ends the list, and `Tab` and
`Shift+Tab` nest and unnest items. In To and Cc, riposte suggests
people from your mail as you type: those you've written to first, then
those who've written to you, newest first; mailing lists and automated
senders are left out. People in your address book follow, even if you've
never mailed them. riposte reads it over CardDAV with the same app
password as your mail, for Gmail and iCloud accounts.

`Ctrl+N`/`Ctrl+P` (or the arrows) choose, `Tab` or
`Enter` takes one, and `Esc` hides them. Each address becomes a chip once
it's finished with a comma, `Enter` or `Tab`, and an address with no `@`
shows in red. `Backspace` removes the chip before the cursor, and a pasted
list becomes chips. In a reply, the quoted
original is folded under one line; `Ctrl+O` (or a click) shows or folds it,
and it's sent in full either way. The title bar shows the draft's subject
and when it was last saved. The body is Markdown;
it goes out as `multipart/alternative`, with the Markdown as the plain-text
part and its rendering as the HTML part.

You can send from more than one address, such as a domain alias set up as
"Send mail as" in Gmail. riposte knows your account's address, the From
addresses in your Sent folder, and any you add with `:from add Name
<address>` (`:from remove address` drops one, `:from` lists them). A reply
goes out from the address the email was sent to. To change it, `Shift+Tab`
up to From and use `j`/`k` or the arrows.

## Installing

```sh
brew install bikeshaving/tap/riposte
# or
npm install -g @b9g/riposte
```

riposte is a single program for macOS and Linux, on Apple silicon, Intel
and ARM, and needs nothing else installed. The npm package picks the right
build for your machine.

## Getting started

Run `riposte`. If no account is set up, it walks you through adding one:
your address, your name, and an app password (Gmail and iCloud need one,
not your normal password; riposte shows where to create it and Ctrl-O opens
the page). It signs in to check, stores the password in your system
keychain (macOS Keychain, or Secret Service on Linux), remembers the
account, and opens your inbox. `riposte setup` runs it again.

## Settings

There is no settings file to edit. `riposte setup` asks for your account
and keeps it, with what you choose as you go (plain text or HTML), in
riposte's database at `~/.local/state/riposte/riposte.db`; the password
stays in your keychain. The message lists cached from the server live in
separate databases under `~/.cache/riposte`, which are safe to delete. Gmail,
iCloud and Yahoo need an app password (with two-step verification on), not
your normal one. Without an account, `riposte` opens a Maildir at `~/Mail`
if there is one, or any Maildir you name.

New mail shows up on its own.

## Reading one message

```sh
riposte message.eml     # a saved message
riposte part.html       # or an HTML file
```

Keys: `j`/`k` to scroll, `Space`/`PageUp`/`PageDown`, `Home`/`End`, arrows,
`q` to quit.

Mail comes from strangers, so Riposte never runs a message's scripts and
loads nothing from the web until you ask: the status line counts the
blocked images, and `i` shows them in that email (`i` again hides them;
nothing is remembered, so the email opens without them next time). Images sent inside the message are always shown. A message's styles are kept inside a shadow root, away
from the client's own interface.

## Development

```sh
npm install
npm start -- --demo # run from source (needs Bun, for JSX)
npm test            # on Bun
npm run compile     # a riposte binary for this machine in dist/
bun scripts/compile.ts all            # binaries for every platform
bun scripts/release.ts 0.1.0          # archives, Homebrew formula, npm packages
npm run typecheck
npm run lint -- --fix
bun bin/riposte.ts fixtures/munroe-responsive.html
```

Pushing a `v*` tag runs `.github/workflows/release.yml`: it tests, builds
everything, makes the GitHub release, publishes to npm (with an `NPM_TOKEN`
secret) and updates the Homebrew tap (with a `TAP_TOKEN` secret).

The plan, and the reasons behind it, is in [`docs/plan.md`](./docs/plan.md).
Engine problems found along the way are written up in
[`docs/engine-gaps.md`](./docs/engine-gaps.md). They are fixed in TermDOM,
not worked around here.

## License

MIT
