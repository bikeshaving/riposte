"""Runs riposte --demo in a real Windows console (ConPTY) and says what it saw.

CI runs this, since nobody here has a Windows machine: it is the nearest
thing to opening riposte in Windows Terminal, which is a ConPTY host too.

    pip install pywinpty pyte
    python scripts/windows-console.py dist/riposte.exe
"""
import sys
import threading
import time

import pyte
from winpty import PtyProcess

COLS, ROWS = 100, 30


def main(exe):
    # The CI log's code page can't print the screen's box-drawing characters.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    process = PtyProcess.spawn([exe, "--demo"], dimensions=(ROWS, COLS))
    screen = pyte.Screen(COLS, ROWS)
    stream = pyte.Stream(screen)
    lock = threading.Lock()
    raw = []

    def pump():
        while True:
            try:
                data = process.read(65536)
            except EOFError:
                return
            if not data:
                continue
            with lock:
                raw.append(data)
                try:
                    stream.feed(data)
                except Exception as error:  # pyte meeting a sequence it can't read
                    print(f"[pyte: {error!r}]")

    threading.Thread(target=pump, daemon=True).start()

    def text():
        with lock:
            return "\n".join(line.rstrip() for line in screen.display)

    def wait(check, seconds):
        start = time.time()
        while time.time() - start < seconds:
            if check(text()):
                return time.time() - start
            time.sleep(0.05)
        return None

    def show(title):
        print(f"\n===== {title} =====")
        print(text())
        sys.stdout.flush()

    failures = []

    def step(name, took, limit=None):
        if took is None:
            failures.append(name)
            print(f"FAIL  {name}")
        else:
            slow = limit is not None and took > limit
            print(f"{'SLOW' if slow else 'ok  '}  {name} ({took:.2f} s)")

    drawn = wait(lambda s: "Inbox" in s and "unread" in s, 30)
    step("the inbox draws", drawn, limit=3)
    show("after start")

    before = text()
    process.write("j")
    step("j moves the cursor", wait(lambda s: s != before, 5))

    process.write("\r")
    opened = wait(lambda s: "to Ada" in s or "earlier email" in s, 10)
    step("Enter opens a conversation", opened)
    show("after Enter")

    process.write("q")
    step("q goes back to the list", wait(lambda s: "to Ada" not in s, 5))

    # Bracketed paste into the search prompt, then Esc.
    process.write("/")
    time.sleep(0.5)
    process.write("\x1b[200~zqxv plover\x1b[201~")
    step(
        "a paste reaches the search prompt",
        wait(lambda s: "/zqxv plover" in s, 5),
    )
    show("after paste")
    process.write("\x1b")
    time.sleep(0.5)

    with lock:
        screen.resize(24, 80)
    process.setwinsize(24, 80)

    def narrow(s):
        lines = [line for line in s.split("\n") if line.strip()]
        return bool(lines) and "unread" in lines[0] and len(lines[0]) <= 80

    step("a resize relays out the screen", wait(narrow, 8))
    show("after resize to 80x24")

    process.write(":q\r")
    closed = wait(lambda s: not process.isalive(), 5)
    step(":q exits", closed)
    if process.isalive():
        process.terminate(force=True)

    with lock:
        joined = "".join(raw)
    print(f"\n{len(joined)} characters of output in all")
    for name, sequence in [
        ("device attributes query", "\x1b[c"),
        ("background colour query", "\x1b]11;?"),
        ("synchronized output", "\x1b[?2026h"),
        ("bracketed paste mode", "\x1b[?2004h"),
        ("mouse reporting", "\x1b[?1006h"),
        ("alternate screen", "\x1b[?1049h"),
    ]:
        print(f"  {'sent' if sequence in joined else 'not seen'}: {name}")

    if failures:
        print(f"\n{len(failures)} failed: {', '.join(failures)}")
        return 1
    print("\nEverything worked.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
