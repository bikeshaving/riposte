# Riposte

A Vim-inspired terminal email client that shows HTML mail the way the sender
designed it. Built on [TermDOM](https://termdom.org), which renders a real
DOM and CSS to the terminal, with [Crank](https://crank.js.org) for the
interface and [Revise](https://github.com/bikeshaving/revise) for editing.

![Ada Lovelace's inbox in the demo, one row per conversation](docs/screenshots/inbox.svg)

![A newsletter from the demo with its product pictures drawn in half blocks](docs/screenshots/newsletter.svg)

```sh
riposte --demo      # a sample mailbox, kept in memory and offline
riposte             # your own account, set up on first run
```

## What works

- **Gmail and iCloud** over IMAP and SMTP, signed in with an app password
  kept in your system keychain. Other providers aren't supported yet.
- **HTML mail as designed,** with layout, colors and images drawn in the
  terminal. Scripts never run, and nothing loads from the web until you ask.
- **Conversations,** Gmail-style, with quoted history folded away.
- **Search** that filters as you type and then adds the server's matches.
- **Writing in Markdown,** sent as plain text and HTML, with address
  suggestions from your mail and your address book.
- **Undo** for archive, delete, read state and sending.
- **A look under the hood:** where each link really goes, whether the
  sender's domain vouched for the email, every header, the delivery route,
  the message's parts and its source.
- **A local cache,** so folders open at once and new mail shows up on its
  own.
- **Several accounts,** one open at a time, and every key rebindable on a
  settings page.

Not yet: a combined inbox across accounts, OAuth sign-in, PGP, scheduled send and
snooze. The [roadmap](docs/plan.md) has the rest.

## Installing

```sh
brew install bikeshaving/tap/riposte
# or
npm install -g @b9g/riposte
```

Homebrew installs a single program for macOS and Linux, on Apple silicon,
Intel and ARM, that needs nothing else installed. The npm package is
riposte's JavaScript and runs on [Bun](https://bun.sh), so it needs Bun
installed; without it, `riposte` says so. To build it yourself, see
[Development](#development).

## Getting started

Run `riposte`. If no account is set up, it walks you through adding one:
your address, your name, and an app password. Gmail and iCloud need one
(with two-step verification on), not your normal password; riposte
shows where to create it and `Ctrl+O` opens the page. It signs in to check,
stores the password in your system keychain (macOS Keychain, or Secret
Service on Linux), remembers the account, and opens your inbox.
`riposte setup` adds another account, as does `:account add` inside riposte.

With more than one account, `g1`, `g2` and so on open each one, and so does
`:account` followed by its number or part of its address. riposte opens the
account you used last. Leaving an account sends any email still waiting to
go, as quitting does. An email is always sent through the server of the
account it's from, whichever account is open. `:account` alone lists the
accounts on the settings page, where `x` twice removes one along with the
password riposte stored for it.

There is no settings file to edit: `:settings` opens a settings page, and
your account and the choices you make there and as you go are kept in
`~/.local/state/riposte/riposte.db`. The password stays in your keychain. Message lists cached from the server live under
`~/.cache/riposte` and are safe to delete.

`?` shows every key wherever you are. The keys follow Vim where Vim has a
meaning for them (`h`/`j`/`k`/`l`, `gg` and `G`, `u` to undo), and Gmail's
for the rest.

## The mailbox

Mail is grouped into conversations: one row per conversation, with who took
part ("Babbage, me (4)") and the date of the newest email, counting your
replies from Sent. Replies are matched by `In-Reply-To` and `References`,
and on Gmail by Gmail's own thread ID. A conversation you've started
replying to shows a red Draft by the sender.

- `j`/`k` move, `gg`/`G` go to the top and bottom, `Ctrl+D`/`Ctrl+U` half a
  page, `Ctrl+E`/`Ctrl+Y` a line
- `l`, `Enter` or `o` open
- `c` writes, and `r`/`R`/`f` reply, reply all and forward
- `a` or `e` archives, `d` or `#` deletes (after a y/n check), `!` marks spam,
  `v` moves to a folder, and `U`/`I` mark unread or read. Each acts on every
  email of the conversation in that folder.
- `s` stars a conversation, or takes the star off. The star goes on the
  conversation's newest email, as in Gmail. A starred row shows `★` where
  an unread one shows `●`.
- `x` selects a conversation and moves down, so `xxx` or `3x` selects three.
  The keys above then act on every selected conversation at once, `u` undoes
  the whole batch, and `Esc` clears the selection.
- `X` unsubscribes from a mailing list, after asking
- `u` undoes
- `Ctrl+R` checks for new mail now
- `:` opens a command line, and `q` or `Ctrl+Q` quits

`gi`, `gs`, `gd`, `gt`, `ga` and `g!` go to Inbox, Starred, Drafts, Sent, All
Mail and Spam, as in Gmail, and `g/` to any folder by name. The folders, with
unread counts, sit beside the list when the terminal is at least 110 columns
wide; otherwise they appear over it when you press `h`, and briefly while
`g` waits for its second key. In the folders, `j`/`k` pick one, `l`, `Enter`
or `Esc` go back to the list, and the letters above work without the `g`.

`Ctrl+W` moves between panes wherever there are two: the folders and the
list, a conversation and your reply, and the settings page's sections and
their settings. `Ctrl+N` shows or hides the folders, and on a wide
terminal riposte remembers which.

The mouse works too: click an email to select it, double-click to open it,
click a folder to open it, and click the folder name in the title bar to
show or hide the folders.

## Searching

`/` filters the loaded messages as you type, highlighting the matching
words. When you pause, it asks the server too and adds what it finds to the
same list. On Gmail that is a search of All Mail, so `from:`,
`has:attachment` and the rest work, and results from another folder are
labeled with it. `Enter` closes the prompt and keeps the results; one `Esc`
clears the search and goes back to where you were.

## Reading

An open conversation is one page, oldest email first, so a draft reply sits
just under the newest. Every email is shown in full under its own From, To,
Date and Subject block, which stays at the top of the screen while you read
that email. It opens at the first unread email, or the newest if you've read
them all. Scrolling moves you to the email at the top. Replies and other keys
act on the email you're on, and the blocks of the others are grey; a click on
a block moves to its email.
Quoted history at the end of an email (from Gmail, Outlook, Apple Mail, iOS
Mail, Thunderbird, or plain `>` quotes) is folded behind "··· show quoted
text".

- `j`/`k` or `Ctrl+E`/`Ctrl+Y` scroll, `Space` pages, `Ctrl+D`/`Ctrl+U`
  move half a page
- `J`/`K` go to the newer or older email in the conversation, and `n`/`p`
  to the next or previous conversation
- `Tab` moves between links, pictures, emails and folded quotes, and
  `Enter` opens the focused one. A picture opens in its app, as an
  attachment does; for a picture inside a link, `Enter` follows the link
  and `o` opens the picture. A click on a picture opens it too.
- `/` finds text, `n`/`N` go to the next or previous match, and `Esc` stops
- `t` switches between HTML and plain text. In the list it sets the choice
  for all mail; in a message, for that email only. The plain text is
  Markdown made from the HTML, the way a quoted reply shows it: headings,
  links, lists and code keep their shape, without the sender's layout.
  Mail sent as plain text only is shown the same way.
- `i` shows the email's remote images, and `i` again hides them. Images sent
  inside the message are always shown.
- `I` always shows images from this sender's address, and `I` again turns
  that off. riposte only does this when the sender checks pass for the
  address's domain, and never in Junk, since remote images tell the sender
  when you opened the email.
- `h`, `Esc` or `q` go back

**Links.** The status line shows where the focused link goes, and riposte
asks before opening it, in a box that shows the whole link. When a link
passes through a known redirect
(Google, Outlook Safe Links and others), the real destination is shown
first. riposte warns when the link's text names one site but the link goes
to another, and when an address uses characters that can imitate another
name (`аpple.com` with a Cyrillic а).

**Attachments** are listed under the headers with their sizes. `A` moves
into the list: `j`/`k` choose, `o` or `Enter` opens one in its app, `s`
saves it to Downloads (never over a file already there), and `Esc` goes
back. Saved files are marked as downloaded, so macOS checks them as it does
browser downloads, and riposte won't open programs or scripts, only save
them.

**Who sent it.** A mark after the sender shows whether their domain
vouched for the email: a green `✓`, a yellow `?` when it's unclear, or a
red `✗` when the checks failed. A sender whose name claims another site,
another address, or a big brand ("Priva t via Drive" from outlook.com) gets a
`?` however the checks went. Lookalike letters and digits in the name
("Раураl", "Amaz0n") count, and so do a brand's other domains
(`paypal-communications.com`, `microsoftonline.com`) as its own. "Apple"
counts only alone or beside words like "Support" or "Music", and "UPS" only
in capitals. Click it or press `gc` to see the checks:
`SPF pass · DKIM pass (example.com, matches From) · DMARC pass`. They're
read from your provider's own `Authentication-Results` header, never from
one the sender could have added. `gh` shows every header, grouped; `gr` the
delivery route, one server per line with the delay at each; `gm` the
message's parts; and `gs` its source.

**Copying.** Drag with the mouse to select text, and `Ctrl+C` copies it.
With nothing selected, `Ctrl+C` takes back an email that is waiting to
send, and otherwise quits. riposte copies with `pbcopy` (or
`wl-copy`, `xclip` or `xsel` on Linux), and over SSH it asks the terminal
to copy, which needs a terminal that supports OSC 52.

## Writing

The body is Markdown. It goes out as `multipart/alternative`, with the
Markdown as the plain text part and its rendering as the HTML part.

A reply is written alongside its conversation: `r` splits the screen, with
the conversation you were reading on top, where emails still open and fold
and links work, and the editor in the lower half. `Ctrl+W` moves between the
two, and so does a click. Drag the line between them to resize the editor. `Esc` saves the draft, closes the editor and
leaves the draft at the top of the conversation as a red Draft with your
text: `Enter`, a click or `r` carries on writing, and
`d` on it deletes it (after a y/n check; `u` brings it back). Sending puts
your email in its place. A new email (`c`) gets the whole screen.

- `Ctrl+S` sends (`Ctrl+Enter` too, in terminals that report it). The email
  waits 10 seconds first, counting down in the status line. `u` or `Ctrl+C` in the list
  brings it back to the editor, and `Ctrl+S` again sends it at once.
  Quitting sends anything still waiting, and an email left waiting by a
  crash is sent the next time riposte starts.
- `Esc` closes and keeps the draft
- `Ctrl+P` switches between the editor and a preview
- `Ctrl+Z`/`Ctrl+Y` undo and redo
- `Ctrl+T` attaches a file. An Attach row opens under Subject: type the
  file's path (`~/` is your home folder) and `Tab` or `Enter` takes a
  suggestion, going into a folder or attaching a file. `Ctrl+T` again
  starts the next file in the same folder. `Backspace` at the
  start of the row selects the last file and a second one removes it.
  Attachments stay with a saved draft, and a forward carries the original's.
  riposte asks before sending an email that mentions an attachment and has
  none.
- `Ctrl+B` adds a Bcc row. People in Bcc get the email without the others
  seeing them; your copy in Sent and a saved draft keep the Bcc line.
- `Ctrl+O` shows or folds the quoted original in a reply. It's sent in full
  either way.
- In a list, `Enter` starts the next item, `Enter` on an empty item ends the
  list, and `Tab`/`Shift+Tab` nest and unnest items

From, To, Cc and Subject sit above the body. `Shift+Tab` moves up into
them, and `Tab` moves through them and back to the body. In To, Cc and
Bcc, riposte suggests people as you type: those
you've written to first, then those who've written to you, then your
address book (over CardDAV, for Gmail and iCloud). `Ctrl+N`/`Ctrl+P` choose,
`Tab` or `Enter` takes one, and `Esc` hides them. Each address becomes a
chip showing the name and the address. `Backspace` selects the chip before
the cursor and a second `Backspace` removes it; `Enter` on a selected chip,
or a click on any chip, turns it back into text to edit. A pasted list
becomes chips.

You can send from more than one address, such as an alias set up as "Send
mail as" in Gmail. riposte knows your account's address, the From addresses
in your Sent folder, and any you add with `:from add Name <address>`
(`:from remove address` drops one, `:from` lists them). A reply goes out
from the address the email was sent to. To change it, go up to From and use
`j`/`k`.

`:signature` opens your signature to write, in Markdown like any email.
`Ctrl+S` or `Esc` keeps it, and new emails and replies then start with it:
under two empty lines, and above the quoted email in a reply. `:signature
address` writes a different one for another From address, and `:signature
none` removes it.

If an alias's domain only accepts mail sent through its own server (a strict
DMARC policy), send that address through the same server Gmail's "Send mail
as" setting names:

```
:from server brian@example.org smtp.example.org:465 username
```

riposte asks for the password, checks it with the server, and keeps it in
your keychain. Mail from that address then goes straight to that server,
and riposte files a copy in Sent itself. `:from server brian@example.org
none` goes back to the account's server.

## Settings

`:settings` opens the settings page. `Ctrl+W` moves to the list of
sections on the left and back, `Tab` or `1`/`2`/`3` switch sections
directly, and `Esc` closes it.

**Keys** lists every action in the mailbox, the folders and an email, with
up to two keys each, the way a game's controls screen does. `j`/`k` choose
an action, `h`/`l` its first or second key, and `Enter` waits for you to
press the new one; a sequence such as `gh` is typed quickly, and a pause
ends it. When the key already does something else, riposte says what, and
`r` takes it from that action, `s` swaps the two, or `Esc` cancels. `x`
clears a key, `r` puts an action's keys back to the defaults, and `R` twice
puts every key back. Only your changes are saved, so improvements to the
defaults still reach the actions you haven't touched. `Esc`, `Ctrl+C`,
`Ctrl+Q` and numbers (which are counts) can't be bound, and the command
line always keeps a key, so `:settings` stays within reach. The help on `?`
shows your keys.

**Reading** switches between opening emails as HTML or plain text, and
lists the senders whose images are always shown, where `x` removes one.

**Accounts** lists your accounts: `Enter` opens one, `x` twice removes one,
and the last row adds another.

## Reading one file

```sh
riposte message.eml     # a saved message
riposte part.html       # or an HTML file
```

## Development

riposte runs on [Bun](https://bun.sh).

```sh
bun install
bun bin/riposte.ts --demo   # run from source
bun test ./tests
bun run typecheck
bun run lint -- --fix
bun run build               # the npm package in dist/
bun run compile             # a riposte binary for this machine in build/
bunx libuild compile --all  # binaries for macOS and Linux, arm64 and x64
bun run fixtures            # after adding or removing a file in fixtures/
```

The build, the binaries, their archives and the Homebrew formula come from
[libuild](https://github.com/bikeshaving/libuild). Fixtures reach a build
through `src/fixturefiles.ts`, which `bun run fixtures` writes.

### Releasing

1. Set the version in `package.json` and push a matching `v*` tag.
   `.github/workflows/release.yml` tests, builds the Linux binaries, attests
   them and drafts a GitHub release. A tag with a suffix (`v0.1.0-rc.1`)
   makes a prerelease.
2. On a Mac at that tag, `bun scripts/macos.ts` builds the macOS binaries,
   signs them with your Developer ID, has Apple notarize them and adds them
   to the draft. It takes a notary profile's name (`bikeshaving-notary` if
   you leave it out).
3. Publish the draft. `.github/workflows/publish.yml` checks that all four
   archives are there, attested or notarized. It stages the JavaScript
   package on npm (with an `NPM_TOKEN` secret), where it goes live once you
   run `npm stage approve`, and it updates the Homebrew tap (with a
   `TAP_TOKEN` secret). A prerelease goes to npm's `next` tag and leaves the
   tap alone.

`gh attestation verify riposte-0.1.0-linux-x64.tar.gz --repo bikeshaving/riposte`
checks a Linux download against the commit and workflow that built it.

The roadmap, and the reasons behind it, is in [`docs/plan.md`](./docs/plan.md).
Problems found in TermDOM along the way are written up in
[`docs/engine-gaps.md`](./docs/engine-gaps.md). They are fixed in TermDOM,
not worked around here.

## License

MIT
