# Plan

Riposte is a Vim-inspired email client for the terminal that shows HTML mail
the way the sender designed it. This file keeps the plan and the reasons
behind it. Engine problems are tracked separately in
[`engine-gaps.md`](./engine-gaps.md).

## The idea

**Vim's grammar over Markdown's structure, in both writing and reading.**

Vim is a language of motions, text objects and operators over units of text.
Markdown gives a document richer units: sections, list items, quotes,
emphasis, links, code and table cells. Riposte joins the two, so every
Markdown construct can be moved to, selected and changed with Vim keys. A
received HTML email has the same structure (headings, paragraphs, lists,
quotes, links), so the reader uses the same keys.

Riposte also aims to be the client that shows what is really in a message:
the raw headers, how it was authenticated, and where its links really go.

## Built

- The local reader: open a Maildir, a folder of `.eml` files, or one
  message. Mail is sanitized (no scripts, nothing remote unless allowed) and
  rendered inside a shadow root, with real pixel sizes.
- The mailbox: folders, Vim keys with counts, `/` to filter, `:` commands.
- Compose in Markdown with a side preview; reply with quoting and threading
  headers.
- Sending over SMTP, with the password read from a command.
- Onboarding for Gmail and iCloud: address, name and app password, a real
  sign-in check with plain explanations, the password stored in the system
  keychain (never in the settings file), and straight into the inbox.
- IMAP: folders by role, newest mail first, reading, read and unread,
  archive and trash, drafts and sent saved to the server (except Sent on
  Gmail, which files it itself), and new mail noticed through IDLE.
- A local cache of message lists (ZenDB on SQLite, under `~/.cache/riposte`):
  the folder list and each folder open from the cache, before the server
  answers, and then sync new, read and deleted mail; older mail loads 200 at
  a time as you scroll. Still to come: message bodies with a size limit,
  Gmail labels and threads, and server search.
- Undo for archive, delete and read state, and undo send: an email waits
  10 seconds in an outbox saved to disk before it goes.

## v1

One account, done well.

- **IMAP and SMTP.** Mail is kept locally as messages with tags. A folder is
  a tag a message can have only one of, so tags cover Gmail labels, IMAP
  folders and notmuch tags alike.
- **The raw email view.** Under the headers, one line with the verdict:
  `SPF pass · DKIM pass (example.com, matches From) · DMARC pass`, read from
  the provider's `Authentication-Results`, trusted only when it carries the
  provider's own name. `:verify` checks for itself with mailauth; it is a
  command, not automatic, because the DNS lookups can reveal that a message
  was opened. Then:
  - `gh` headers, grouped
  - `gr` the delivery route, one hop per `Received:` header, with delays
  - `gm` the MIME tree, with every part openable
  - `gs` the source
- **HTML and text.** One key switches between the parts, with a default per
  sender. A missing text part can be generated (and says so). A text part
  that disagrees with the HTML is flagged.
- **Links.** Show where each link really goes; warn when the text names a
  different domain; show lookalike domains in punycode. Riposte opens links
  itself: a click or Enter asks first with the full address, only `http`,
  `https` and `mailto` are allowed, `mailto` opens the composer, and web
  links open with the OS `open` command. TermDOM does not emit terminal
  hyperlinks (OSC 8), because then the terminal would open them unchecked.
- **PGP reading.** Check signatures and decrypt through the user's own `gpg`.
  The status line lives in riposte's interface, outside the message's shadow
  root, so no message can fake it. Decrypted mail never loads remote content.

## Decided, not built

### Shipping

- One program everywhere: a Bun binary per platform (`bun build --compile`
  with `--target`), for macOS and Linux on arm64 and x64.
- npm ships the binary, the way esbuild does: one package per platform
  holding its binary, marked with `os` and `cpu`, and a main `riposte`
  package that lists them as optional dependencies. Its small bin script finds
  the right binary and runs it, and a `postinstall` swaps the binary in where
  install scripts are allowed. Users never need Bun, and Node is only a
  launcher.
- The same binaries go to GitHub Releases and a formula in the bikeshaving
  Homebrew tap.
- Tests run on Bun only.
- Built: `scripts/compile.ts` (binaries), `scripts/package.ts` (npm
  packages), `scripts/release.ts` (archives, checksums, formula) and a
  release workflow on `v*` tags. Not done yet: notarizing the macOS
  binaries (needs an Apple Developer ID), so a binary downloaded in a
  browser is stopped by Gatekeeper; Homebrew and npm installs are not.

### The editor

- One pane, formatted in place, with the Markdown syntax hidden except on
  the cursor's line (like Vim's conceal). Revise supports this: an element
  with `data-content` counts toward the text but shows nothing.
- `:preview` shows the real outgoing HTML before sending.
- Vim editing inside the composer: motions, text objects, operators,
  registers, undo grouping and `.`.
- Markdown-aware keys:
  - `]]` `[[` next and previous heading; `{` `}` next and previous block;
    `gx` open the link under the cursor
  - `ih`/`ah` section, `il`/`al` list item, `iq`/`aq` quote, `i*` emphasis,
    `ik` link text, `ic` code, `it` table cell
  - `ys`, `ds`, `cs` to add, remove and change syntax, as in vim-surround;
    `gb` + motion to bold
  - `>>` `<<` nest a list item or change a heading's level
  - `o` continues a list or a quote; `gq` rewraps to 72 columns; `za` folds
    a section or quoted history
- Visual mode opens a palette next to the selection: `b` bold, `i` italic,
  `u` underline, `s` strikethrough, `c` code, `k` link, `>` quote, `-` list,
  `1`–`6` heading, `r` `g` `y` `p` colors, `h` highlight, `x` remove. Typing
  searches it. `.` repeats the last action. The same select-then-act palette
  works on messages in the mailbox and on text in the reader.

### The draft model

- A draft is Markdown with two additions:
  - bracketed spans for color, as in Pandoc: `[Friday]{.red}`, with
    `style="…"` for anything else
  - HTML blocks for content Markdown cannot hold, such as the original of a
    reply to HTML mail, shown rendered and edited as one unit
- Sent mail is `multipart/alternative`: the Markdown with the extensions
  removed as `text/plain`, then `text/html` with styles inline on each
  element, because some clients strip `<style>`.

### Drafts on the server

- Saved to the server's Drafts folder with IMAP `APPEND`. Each save uploads
  a new copy and removes the old one, found by an `X-Riposte-Draft` header.
- Riposte rebuilds the Markdown from its own HTML. The HTML is regular, with
  small `data-md` hints where it is ambiguous, and tests check that Markdown
  → HTML → Markdown gives back the input.
- An `X-Riposte-Source` hash tells when the draft was edited elsewhere, for
  example in Gmail's web app. Then the conversion is best effort, with a
  note.
- No `text/markdown` part, for now. Almost no client knows the type, one
  published test saw Gmail show it as an attachment, and nobody has tested it
  inside `multipart/alternative`. It can come back if real-account tests show
  that Gmail, Apple Mail and both Outlooks leave it alone.

- Search and tags, notmuch-style, then computed tags. Mail is a clear,
  everyday showcase for typed classification, and a way into that space.
  In order:
  1. A local index. Every message's headers in SQLite (FTS5 for full text),
     with Gmail labels (X-GM-LABELS) as tags and Gmail thread IDs
     (X-GM-THRID) as threads. One building block: a message plus tags, not a
     model per feature. Kept current by UID; body text added later, recent
     mail first. A query language (`from:` `to:` `subject:` `date:` `tag:`
     `is:unread` and quoted phrases) that answers offline and instantly, with
     Gmail's search as the fallback for unindexed mail. Saved searches are
     first-class.
  2. Computed tags from a System One model (typed questions answered with
     calibrated probabilities, such as Jev). A label becomes a question asked
     of every message: Choice for kind (correspondence, newsletter, receipt,
     alert, spam), yes/no for needs-a-reply, receipt or time-sensitive, Score
     for importance. Answers are stored with their probabilities, so search
     and display stay local and offline, and only new mail is asked. High
     confidence applies a tag silently; medium shows a suggestion confirmed
     with one key; corrections become examples. Opt-in, sending only sender,
     subject and a short snippet, behind a small interface (questions in,
     typed answers out) so rules, a local model or another provider can
     replace it. The list gets a one-character tag column, and `g` jumps
     reach computed tags as well as folders.
  3. Pipes and a scriptable command line: a `|` key that pipes the current
     message to a shell command, and `riposte search QUERY --json` and
     friends, so a single binary still works with other tools.
- Loading states: one quiet indicator in the title bar, a spinner and what
  is being waited on (loading a folder, searching, opening, checking mail,
  saving, sending, loading older mail), shown only while waiting and never
  in place of the unread count. Results still go to the notice line.
- Contacts and a calendar, started. Address suggestions in To and Cc are
  in; the invitation card and an agenda view wait on the
  `contacts-calendar` branch, and chips and CardDAV are not started.
  riposte stands apart from webmail-in-a-terminal clients by being
  terminal-fluent: dense screens designed for the terminal from the ground
  up, not a web layout ported over. Contacts and calendar must follow that
  rule too.
  - Contacts are built from mail: everyone who has written to the user or
    been written to, ranked by how often and how recently. Recipient fields
    become chips with suggestions (arrows or Ctrl+N/Ctrl+P to choose, Tab or
    Enter to accept, Backspace to remove, pasted lists split). CardDAV sync
    later (iCloud works with app passwords; Google needs OAuth).
  - Calendar starts from invitations: a dense card at the top of the message
    (title, local time, place, organizer, attendees) with keys to accept,
    decline or say maybe, sending a standard iTIP reply. Later an agenda view
    over every event seen, with events stored like messages with tags.

## Later

- **Mail flow:** a Screener for new senders (approving a sender also allows
  their remote images); Imbox, Feed and Paper Trail; the Feed as one
  continuous scroll of newsletters; tabs of saved searches; a triage mode
  that acts and moves on; Reply Later with a focus mode.
- **Timed actions:** snooze, scheduled send, "remind me if nobody replies".
  These need something running at the time: riposte open, riposte on a
  server, or Gmail's API.
- **Vim power:** macros with `:g`, marks (uppercase marks as lasting
  bookmarks), the jump list, splits, drafts as buffers, undo for mailbox
  actions.
- **Drafts:** the whole draft as one Markdown document with front matter
  (`to:`, `subject:`, `sign:`, `encrypt:`); address completion with
  `Ctrl-x Ctrl-o`; signatures and templates as Markdown files.
- **Security:** PGP writing and Autocrypt, with drafts of encrypted mail
  stored encrypted to yourself; key lookups only with consent; then S/MIME.
- **Unix:** subcommands (`riposte search`, `riposte send`, `riposte
  unread`); hooks on new mail; working with mbsync and notmuch; Sieve.
- **The terminal:** dark mode that follows the terminal's background (needs
  TermDOM); copying over SSH with OSC 52; notifications.
- **Personalization:** a `user.css` for the whole interface.
- **Developers and senders:** patch series with `git am` or `b4`; mailing
  list archives as read-only folders; `:set width=375px` to see the phone
  layout; notes on what Gmail or Outlook would strip.
- **Contacts:** completion from addresses seen in your mail, from a lookup
  command you configure (like mutt's `query_command`: `khard`, `abook`,
  `notmuch address`), or read-only CardDAV.
- **Invites:** show `text/calendar` parts as a card; accept or decline by
  sending the standard reply (iTIP/iMIP, `METHOD:REPLY`), which needs no
  calendar access; hand the `.ics` to your calendar app or a command; show
  "you're busy then" only if a calendar command or CalDAV is configured.
- **Other:** several accounts and addresses; running over SSH on a server.
- **Undecided:** AI features.

## Out of scope

- Running a mail server. Riposte works on top of Gmail, iCloud, Yahoo,
  Fastmail and the like, over IMAP and SMTP, with provider extras when a
  server offers them.
- Read receipts and tracking of recipients.
- Owning contacts, calendars or files. They stay in your tools. Riposte
  reads them through commands you configure or through CardDAV and CalDAV,
  answers invites by email, and opens attachments and links in your apps.
- A mode that renders mail for other clients.
- Reading Apple Mail's local store. It needs Full Disk Access for the whole
  terminal, its format is undocumented and changes between macOS versions,
  and changes can't be written back. Speed and offline reading come from
  riposte's own cache instead.

## Beyond riposte (ideas, not plans)

A Unix-style suite: small TermDOM programs that each own one thing and share
open formats rather than a database. Mail in Maildir, contacts as vCard
files, calendars as iCalendar files (the layout vdirsyncer syncs), and notes
as Markdown. They would share one grammar (Vim over Markdown's structure)
and the same parts: the message view, the editor, the key layer and the
palette. Parkour, the planned browser, would be one of them. The pieces
become shared packages only when a second program needs them.

## Open questions

- What to build next: the raw email view with the HTML/text toggle, or the
  Markdown round trip.
- Real-account tests, once IMAP works: does each provider keep an uploaded
  draft byte for byte, and after it is opened or edited in the web app? How
  do Gmail, Apple Mail and both Outlooks show a `text/markdown` part?
- Gmail sign-in: app passwords work for early users; OAuth with full mailbox
  access needs Google's security review before public release.
- Whether PGP reading is in v1.
- Whether copying belongs in TermDOM. For now riposte does it: Ctrl-C with
  text selected copies it (cancelling TermDOM's close through
  `beforeunload`), and with nothing selected it quits; Ctrl-Q always quits.
- The key bindings, after the user's feedback on the current set.
