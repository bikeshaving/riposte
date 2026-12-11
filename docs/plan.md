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

- **Reading.** HTML mail is sanitized (no scripts, nothing remote unless
  allowed) and drawn inside a shadow root, with real pixel sizes.
  Conversations are one page with quoted history folded. One key switches
  between HTML and plain text, and a missing text part is made from the HTML.
- **The raw email view.** A mark after the sender gives the verdict from the
  provider's own `Authentication-Results`, trusted only when it carries the
  provider's name. `gc` shows the checks, `gh` the headers, `gr` the delivery
  route with delays, `gm` the MIME parts and `gs` the source.
- **Links.** Where each link really goes, through known redirects; warnings
  when the text names a different site, and for lookalike international
  names. Riposte opens links itself, after asking, and only `http`, `https`
  and `mailto`. TermDOM does not emit terminal hyperlinks (OSC 8), because
  then the terminal would open them unchecked.
- **The mailbox.** Gmail-style conversations, folders (beside the list on a
  wide terminal), Vim keys with counts, `:` commands, the mouse, and search
  that filters the list as you type and then adds the server's matches. `s`
  stars, and `x` selects several conversations for the next key to act on.
- **The keys.** Vim's where Vim has a meaning (`u` undo, `gg`/`G`, `g` as a
  prefix), Gmail's for the rest, with `R` for reply all and `a` for archive.
  Every key can be changed on the settings page, and the help is generated
  from the same table.
- **Settings.** `:settings`: keys, set the way a game's controls screen sets
  them; reading preferences; accounts.
- **Accounts.** Onboarding for Gmail and iCloud: address, name and app
  password, a real sign-in check with plain explanations, and the password
  in the system keychain. Several accounts, one open at a time: `g1`, `g2`
  and `:account` switch, and email always goes out through the server of
  the account it's from.
- **IMAP and SMTP.** Folders by role, read state, archive, trash, spam and
  move, drafts and sent saved to the server (except Sent on Gmail, which
  files it itself), and new mail through IDLE.
- **A local cache** of message lists (ZenDB on SQLite, under
  `~/.cache/riposte`), so folders open before the server answers. Older mail
  loads 200 at a time as you scroll.
- **Writing.** Markdown with a preview, sent as `multipart/alternative`;
  replies with quoting and threading headers; recipient chips with
  suggestions from your mail and from CardDAV; Bcc; several From addresses,
  each with its own signature.
- **Undo** for archive, delete and read state, and undo send: an email waits
  10 seconds in an outbox saved to disk before it goes. One still there
  when riposte next starts goes to Drafts, not out.
- **Shipping.** Built with libuild: an npm package that runs on Bun, and a
  standalone binary per platform for GitHub Releases and a Homebrew tap,
  from workflows on `v*` tags and published releases. `scripts/macos.ts`
  signs the macOS binaries with a Developer ID and has Apple notarize them.
- **Windows.** The credential store, shell, clipboard and folders have
  Windows equivalents, the tests pass there, and CI drives the binary in a
  real console (ConPTY). Not yet signed, or tried in Windows Terminal.

## Next

- **The composer's keys** in the same table, so they can be changed too.
  `Ctrl+W` (switch panes) is the one most in the way: elsewhere it deletes a
  word.
- **Accounts in the folder pane,** with their unread counts, and a combined
  inbox later.
- **`$EDITOR` in an embed:** the body written in the user's own editor,
  inside the composer, with its chrome turned off per editor.
- **Real-account use.** Daily use on Gmail and iCloud, and the questions in
  [Open questions](#open-questions).
- **The email view in an iframe,** now that TermDOM draws iframes.
- **`:verify`,** checking SPF, DKIM and DMARC for itself with mailauth. It is
  a command, not automatic, because the DNS lookups can reveal that a
  message was opened.
- **A default per sender** for HTML or plain text, and a flag when a text
  part disagrees with the HTML.
- **PGP reading.** Check signatures and decrypt through the user's own
  `gpg`. The status line lives in riposte's interface, outside the message's
  shadow root, so no message can fake it. Decrypted mail never loads remote
  content.
- **A first release,** as a technical preview.
- **Windows signing** with Azure Trusted Signing.

## Decided, not built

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

### Search and tags

Notmuch-style search and tags, then computed tags. Mail is a clear,
everyday showcase for typed classification. In order:

1. A local index. Every message's headers in SQLite (FTS5 for full text),
   with Gmail labels (X-GM-LABELS) as tags. One building block: a message
   plus tags, not a model per feature. Kept current by UID; body text added
   later, recent mail first. The query language riposte already has (`from:`
   `subject:` `is:unread` and quoted phrases) grows `to:`, `date:` and
   `tag:` and answers offline, with the server's search for unindexed mail.
   Saved searches are first-class.
2. Computed tags from a model that answers typed questions with calibrated
   probabilities. A label becomes a question asked of every message: a
   choice for kind (correspondence, newsletter, receipt, alert, spam),
   yes/no for needs-a-reply or time-sensitive, a score for importance.
   Answers are stored with their probabilities, so search and display stay
   local and offline, and only new mail is asked. High confidence applies a
   tag silently; medium shows a suggestion confirmed with one key;
   corrections become examples. Opt-in, sending only sender, subject and a
   short snippet, behind a small interface (questions in, typed answers out)
   so rules, a local model or another provider can replace it.
3. Pipes and a scriptable command line: a `|` key that pipes the current
   message to a shell command, and `riposte search QUERY --json` and
   friends, so a single binary still works with other tools.

### Calendar

Riposte stands apart from webmail-in-a-terminal clients by being
terminal-fluent: dense screens designed for the terminal, not a web layout
ported over. The calendar must follow that rule too. It starts from
invitations: a dense card at the top of the message (title, local time,
place, organizer, attendees) with keys to accept, decline or say maybe,
sending a standard iTIP reply. Later, an agenda view over every event seen,
with events stored like messages with tags.

## Later

- **Mail flow:** a Screener for new senders (approving a sender also allows
  their remote images); Imbox, Feed and Paper Trail; the Feed as one
  continuous scroll of newsletters; tabs of saved searches; a triage mode
  that acts and moves on; Reply Later with a focus mode.
- **Timed actions:** snooze, scheduled send, "remind me if nobody replies".
  These need something running at the time: riposte open, riposte on a
  server, or Gmail's API.
- **Vim power:** macros with `:g`, marks (uppercase marks as lasting
  bookmarks), the jump list, splits, drafts as buffers, redo for mailbox
  actions.
- **Drafts:** the whole draft as one Markdown document with front matter
  (`to:`, `subject:`, `sign:`, `encrypt:`); address completion with
  `Ctrl-x Ctrl-o`; signatures and templates as Markdown files.
- **Security:** PGP writing and Autocrypt, with drafts of encrypted mail
  stored encrypted to yourself; key lookups only with consent; then S/MIME.
- **Unix:** subcommands (`riposte search`, `riposte send`, `riposte
  unread`); hooks on new mail; working with mbsync and notmuch; Sieve.
- **The terminal:** dark mode that follows the terminal's background (needs
  TermDOM); notifications.
- **Personalization:** a `user.css` for the whole interface.
- **Developers and senders:** patch series with `git am` or `b4`; mailing
  list archives as read-only folders; `:set width=375px` to see the phone
  layout; notes on what Gmail or Outlook would strip.
- **Contacts:** completion from a lookup command you configure (like mutt's
  `query_command`: `khard`, `abook`, `notmuch address`).
- **Invites:** hand the `.ics` to your calendar app or a command; show
  "you're busy then" only if a calendar command or CalDAV is configured.
- **Accounts:** a combined inbox; more providers in onboarding (Fastmail,
  Yahoo, any IMAP server); OAuth sign-in.
- **Other:** running over SSH on a server.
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

- Real-account tests: does each provider keep an uploaded draft byte for
  byte, and after it is opened or edited in the web app? How do Gmail,
  Apple Mail and both Outlooks show a `text/markdown` part?
- Gmail sign-in: app passwords work for now; OAuth with full mailbox access
  needs Google's security review.
- Whether PGP reading comes before the first release.
- Whether copying belongs in TermDOM. For now riposte does it: `Ctrl+C` with
  text selected copies it (cancelling TermDOM's close through
  `beforeunload`), and with nothing selected it quits; `Ctrl+Q` always quits.
