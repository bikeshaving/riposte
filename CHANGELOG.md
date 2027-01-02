# Changelog

All notable changes to `@b9g/riposte` are documented here. This project
adheres to [Semantic Versioning](https://semver.org).

## 0.1.0 - Unreleased

The first release.

- Installs from Homebrew (`bikeshaving/tap/riposte`) and the Bike Shaving
  apt repository as one signed program with nothing else to install, and
  from npm as `@b9g/riposte`.
- The npm package runs on Bun when it's installed, and on Node.js 22.13 or
  later otherwise.
- Gmail and iCloud over IMAP and SMTP, signed in with an app password kept
  in the system keychain.
- HTML mail drawn in the terminal with its layout, colors, and images;
  scripts never run, and nothing loads from the web until you ask.
- Conversations, search, writing in Markdown, undo for moves and sending,
  several accounts, and every key rebindable.
- A sent email slides off the bottom of the screen while it waits to go,
  and `u` brings it back.
- `O` opens an email outside riposte: in Gmail's web app on Gmail, and in
  the system's mail app otherwise.
- `riposte --incognito` writes nothing down, and an account added while
  incognito keeps its password in memory only.
- `riposte forget`, `riposte clear-cache` and `riposte uninstall` delete
  an account, the mail kept offline, or everything riposte keeps.
- riposte keeps no log: an error shows in the app and prints when you quit.
- An attachment opened in another app is a copy, deleted when riposte quits.
- `Ctrl+D` deletes the draft you're writing, after asking, and `u` brings it
  back.
- On a wide screen everything keeps to one column on the left, against the
  folders: the list, an email, a draft, the keys and Settings, with the bars'
  text lined up to it. From 150 columns it widens to 140, with more room for
  names.
- Rows from yesterday show the time, as today's do, since the day is above
  them.
- `Ctrl+G` sends, and `Ctrl+S` saves the draft and keeps you writing.
