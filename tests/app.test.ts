import {mkdtemp, readFile, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

import {afterAll, expect, test} from "@b9g/libuild/test";
import {SMTPServer} from "smtp-server";

import {type Config, readState} from "../src/config.ts";
import {FakeIMAPStore, writeDemo} from "../src/demo.ts";
import {readMessage} from "../src/message.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, frame, type} from "./terminal.ts";

const delivered: string[] = [];
const server = new SMTPServer({
	secure: false,
	disableReverseLookup: true,
	closeTimeout: 100,
	authOptional: true,
	disabledCommands: ["STARTTLS"],
	onData(stream, _session, callback) {
		const chunks: Buffer[] = [];
		stream.on("data", (chunk: Buffer) => chunks.push(chunk));
		stream.on("end", () => {
			delivered.push(Buffer.concat(chunks).toString());
			callback();
		});
	},
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.server.address() as {port: number}).port;

const aliasDelivered: Array<{user: string; pass: string; raw: string}> = [];
const aliasServer = new SMTPServer({
	secure: false,
	disableReverseLookup: true,
	closeTimeout: 100,
	allowInsecureAuth: true,
	disabledCommands: ["STARTTLS"],
	onAuth(auth, session, callback) {
		(session as unknown as {login: [string, string]}).login = [
			auth.username ?? "",
			auth.password ?? "",
		];
		callback(null, {user: auth.username});
	},
	onData(stream, session, callback) {
		const chunks: Buffer[] = [];
		stream.on("data", (chunk: Buffer) => chunks.push(chunk));
		stream.on("end", () => {
			const [user, pass] =
				(session as unknown as {login: [string, string]}).login;
			aliasDelivered.push({user, pass, raw: Buffer.concat(chunks).toString()});
			callback();
		});
	},
});
await new Promise<void>((resolve) =>
	aliasServer.listen(0, "127.0.0.1", resolve));
const aliasPort = (aliasServer.server.address() as {port: number}).port;
const checked: Array<{host: string; user?: string; secret: string}> = [];
const secrets: Array<[string, string | null]> = [];

const root = await mkdtemp(join(tmpdir(), "riposte-app-"));
const store = await FakeIMAPStore.start();
await writeDemo(store, Date.parse("2026-09-29T12:00:00Z"));
const config: Config = {
	from: "You <you@example.com>",
	smtp: null,
	imap: null,
	statePath: join(root, "state", "riposte.db"),
	sendDelay: 0,
};
const terminal = new FakeTerminal({cols: 100, rows: 30});
const copied: string[] = [];
const opened: URL[] = [];
const session = await openApp(store, config, {
	transport: terminal.transport,
	cellSize: CELL,
	open: (url) => opened.push(url),
	sending: {
		check: (smtp, secret) => {
			checked.push({host: smtp.host, user: smtp.user, secret});
			return Promise.resolve();
		},
		storeSecret: (account, secret) => {
			secrets.push([account, secret]);
			return Promise.resolve();
		},
		deleteSecret: (account) => {
			secrets.push([account, null]);
			return Promise.resolve();
		},
	},
	clipboard: {
		env: {},
		platform: "darwin",
		run: (_, __, input) => {
			copied.push(input);
			return Promise.resolve();
		},
	},
});
const document = session.term.document as any;

async function until(check: () => unknown): Promise<void> {
	for (let i = 0; i < 300 && !(await check()); i++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	if (!(await check())) {
		throw new Error(
			`Gave up waiting for ${check.toString()}; rows ${
				document.querySelectorAll(".row").length
			}, notice ${
				JSON.stringify(document.querySelector(".notice")?.textContent)
			}`,
		);
	}
}

const press = (keys: string) => type(terminal, session.term, keys);
const rows = () => [...document.querySelectorAll(".row")];
const selected =
	() => document.querySelector(".row.selected .subject").textContent;
const notice = () => document.querySelector(".notice")?.textContent ?? "";

test("the inbox lists the demo mail, newest first", async () => {
	await until(() => rows().length === 10);
	expect(selected()).toBe("Notes on the Analytical Engine");
	expect(document.querySelectorAll(".row.unread").length).toBe(3);
	expect(document.querySelector(".titlebar").textContent).toContain("3 unread");
	expect(document.querySelector(".side")).toBe(null);
	await press("h");
	await until(() => document.querySelector(".side .item.current .unread"));
	expect(
		document.querySelector(".side .item.current .unread").textContent,
	).toBe("3");
	await press("l");
	expect(document.querySelector(".side")).toBe(null);
	await press("h");
	expect(document.querySelector(".side")).not.toBe(null);
	await press("\x1b");
	expect(document.querySelector(".side")).toBe(null);
});

test("j, counts, End and Home move the selection", async () => {
	await press("j");
	expect(selected()).toBe("Your receipt from Product Name");
	await press("2j");
	expect(selected()).toBe("Invoice Invoice Id");
	await press("\x1b[F");
	expect(selected()).toBe("[Shapelib] need some help");
	await press("\x1b[H");
	expect(selected()).toBe("Notes on the Analytical Engine");
});

test("Enter opens a message and marks it read; q goes back", async () => {
	await press("\r");
	await until(() => document.querySelector(".email.active mail-view"));
	const view = document.querySelector(".email.active mail-view");
	expect(view.shadowRoot.textContent).toContain("Analytical Engine weaves");
	expect(
		document.querySelector(".email.active .headers").textContent,
	).toContain("Ada Lovelace");
	await press("q");
	await until(() => rows().length === 10);
	await until(() =>
		document.querySelector(".titlebar").textContent.includes("2 unread"),
	);
});

test("t in the list sets plain text for all mail, and t in a message for that email only", async () => {
	const shown = () =>
		document.querySelector(
			".email.active .version:not(.hidden) mail-view",
		).shadowRoot
			.textContent;
	const plainShown = () =>
		document
			.querySelector(".email.active .version:not(.hidden) mail-view")
			.shadowRoot
			.querySelector("mail-body")
			.classList.contains("riposte-markdown");
	await press("t");
	expect(document.querySelector(".titlebar .mode").textContent).toBe(
		"plain text",
	);
	await until(async () =>
		(await readState(config.statePath!)).plain === true,
	);
	await press("\r");
	await until(() => document.querySelector(".email.active mail-view"));
	expect(plainShown()).toBe(true);
	await press("t");
	expect(plainShown()).toBe(false);
	expect(shown()).toContain("notes");
	expect(document.querySelector(".titlebar .mode")).toBe(null);
	expect(notice()).toBe("HTML");
	await press("h");
	await until(() => rows().length === 10);
	expect(document.querySelector(".titlebar .mode").textContent).toBe(
		"plain text",
	);
	await press("\r");
	await until(() => document.querySelector(".email.active mail-view"));
	expect(plainShown()).toBe(true);
	await press("h");
	await press("t");
	await until(() => rows().length === 10);
	expect((await readState(config.statePath!)).plain).toBe(false);
});

test("the folders show the key that jumps to each one", async () => {
	await press("g");
	await until(() => document.querySelector(".side"));
	expect(document.querySelector(".side .item.current kbd").textContent).toBe(
		"i",
	);
	await press("\x1b");
	expect(document.querySelector(".side")).toBe(null);
});

test("/ filters the list, highlights matches, and Esc clears it", async () => {
	await press("/");
	await until(() => document.querySelector(".prompt input"));
	await press("postmark");
	expect(rows().length).toBe(3);
	const marks = [...document.querySelectorAll(".row .match")];
	expect(marks.length).toBeGreaterThan(0);
	for (const mark of marks) {
		expect((mark as any).textContent.toLowerCase()).toBe("postmark");
	}

	await press("\x1b");
	expect(document.querySelector(".prompt")).toBe(null);
	await until(() => rows().length === 10);
	expect(document.querySelector(".row .match")).toBe(null);
});

test("/ adds what the server finds, Enter keeps it, and one Esc goes back", async () => {
	await press("j");
	expect(selected()).toBe("Your receipt from Product Name");
	await press("/");
	await until(() => document.querySelector(".prompt input"));
	await press("jacquard loom");
	expect(rows().length).toBe(0);
	await until(() => rows().length > 0);
	expect(selected()).toBe("Notes on the Analytical Engine");
	expect(document.querySelector(".titlebar .search").textContent).toBe(
		"“jacquard loom”",
	);
	expect(document.querySelector(".titlebar .count").textContent).toBe(
		rows().length === 1 ? "1 match" : `${rows().length} matches`,
	);
	await press("\r");
	expect(document.querySelector(".prompt")).toBe(null);
	expect(rows().length).toBeGreaterThan(0);
	await press("/");
	await until(() => document.querySelector(".prompt input"));
	expect(document.querySelector(".prompt input").value).toBe("jacquard loom");
	await press("\r");
	await press("\x1b");
	await until(() => rows().length === 10);
	expect(document.querySelector(".titlebar .search")).toBe(null);
	expect(selected()).toBe("Your receipt from Product Name");
	await press("\x1b[H");
});

test("r replies in Markdown with a live preview", async () => {
	await press("r");
	await until(() => document.querySelector(".compose"));
	const to = document.querySelector('.recipients[data-name="to"]');
	expect(to.querySelector(".chip").textContent).toBe(
		" Ada Lovelace ada@example.com ",
	);
	expect(to.parentElement.value).toBe("Ada Lovelace <ada@example.com>, \n");
	expect(document.querySelector(".field input").value).toBe(
		"Re: Notes on the Analytical Engine",
	);
	expect(document.activeElement.className).toBe("text");
	await press("**Bold** idea");
	const text = document.querySelector(".text");
	expect(text.firstElementChild.textContent).toBe("**Bold** idea");
	expect(text.textContent).not.toContain("r**Bold**");
	expect(document.querySelector(".preview")).toBe(null);
	await press("\x10");
	await until(() => document.querySelector(".preview mail-view"));
	const preview = document.querySelector(".preview mail-view").shadowRoot;
	await until(() => {
		const strong = preview.querySelector("strong");
		return strong && strong.textContent === "Bold";
	});
	expect(preview.querySelector("blockquote")).not.toBe(null);
	await press("\x10");
	await until(() => !document.querySelector(".preview"));
});

test("a reply folds the quote, keeps it in the text, and shows the draft in the title", async () => {
	const fold = document.querySelector(".quote-fold");
	expect(fold.open).toBe(false);
	expect(fold.querySelector("summary").textContent).toBe(
		"Ada Lovelace wrote · 13 lines · Ctrl+O to show",
	);
	const area = document.querySelector(".editor content-area");
	expect(area.value).toContain("> Hi,");
	expect(area.value).not.toContain("wrote · 13 lines");
	await press("\x0f");
	expect(document.querySelector(".quote-fold").open).toBe(true);
	await press("\x0f");
	expect(document.querySelector(".quote-fold").open).toBe(false);
	expect(
		document.querySelector(
			".pager .email.active .headers .subject",
		).textContent,
	).toBe("Notes on the Analytical Engine");
	expect(document.querySelector(".titlebar .count").textContent).toBe(
		"not saved yet",
	);
	expect(document.querySelector(".fields .summary")).toBe(null);
	expect(document.querySelector('.recipients[data-name="to"]').textContent)
		.toContain("Ada Lovelace");
});

test("Enter inside the opened quote keeps the quote folded together", async () => {
	await press("\x0f");
	const area = document.querySelector(".editor content-area");
	const at = area.value.indexOf("> Hi,") + "> Hi,".length;
	area.setSelectionRange(at, at);
	await press("\r");
	await press("My answer");
	const opened = document.querySelector(".quote-fold");
	expect(opened).not.toBe(null);
	expect(opened.querySelectorAll(":scope > div").length).toBe(15);
	expect(opened.textContent).toContain("My answer");
	expect(area.value).toContain("> Hi,\nMy answer\n");
	await press("\x1a\x1a");
	await until(() => !area.value.includes("My answer"));
	const inside = area.value.indexOf("> Hi,") + 2;
	area.setSelectionRange(inside, inside);
	await press("\x0f");
	expect(document.querySelector(".quote-fold").open).toBe(false);
	const caretLine = document.getSelection().focusNode;
	expect(document.querySelector(".quote-fold").contains(caretLine)).toBe(false);
	const fold = document.querySelector(".quote-fold");
	expect(fold.previousElementSibling.contains(caretLine)).toBe(true);
});

test("the arrow keys skip the folded quote and step into the open one", async () => {
	const area = document.querySelector(".editor content-area");
	const lineAt = () => {
		const node = document.getSelection().focusNode;
		const element = node.nodeType === 1 ? node : node.parentElement;
		return element.closest(".text > div, .text > details > div").textContent;
	};
	area.setSelectionRange(0, 0);
	await press("\x1b[B");
	expect(lineAt()).toBe("");
	await press("\x1b[B");
	expect(lineAt()).toBe("");
	await press("\x0f");
	await press("\x1b[B");
	expect(lineAt()).toMatch(/^On .* wrote:$/);
	await press("\x1b[B");
	expect(lineAt()).toBe("> Hi,");
	await press("\x1b[A\x1b[A");
	expect(lineAt()).toBe("");
	await press("\x0f");
	area.setSelectionRange(0, 0);
});

test("Ctrl+Z undoes and Ctrl+Y redoes in the editor", async () => {
	await press("\x1a");
	expect(
		document.querySelector(".text").firstElementChild.textContent,
	).not.toContain("idea");
	await press("\x19");
	expect(document.querySelector(".text").firstElementChild.textContent).toBe(
		"**Bold** idea",
	);
});

test("Ctrl+G without SMTP refuses, Ctrl+S saves and keeps writing, and Esc closes", async () => {
	await press("\x07");
	await until(() => notice().includes("No SMTP server"));
	expect(document.querySelector(".compose")).not.toBe(null);
	await press("\x13");
	await until(() => notice() === "Saved to Drafts.");
	expect(document.querySelector(".compose")).not.toBe(null);
	await press("\x1b");
	await until(() => rows().length === 10);
	const marked = rows().filter((row) => row.querySelector(".from .draft"));
	expect(marked.map((row) => row.querySelector(".subject").textContent))
		.toEqual(["Notes on the Analytical Engine"]);
	await press("h");
	expect(document.querySelector(".side").textContent).toContain("Drafts");
	await press("l");
});

test("Esc on an empty draft just closes it", async () => {
	await press("c");
	await until(() => document.querySelector(".compose"));
	expect(rows().length).toBe(10);
	expect(notice()).toBe("");
	await press("\x1b");
	await until(() => !document.querySelector(".compose"));
	await new Promise((resolve) => setTimeout(resolve, 100));
	expect(notice()).toBe("");
});

test("Esc on an untouched reply just closes it", async () => {
	await press("r");
	await until(() => document.querySelector(".compose"));
	await press("\x1b");
	await until(() => !document.querySelector(".compose"));
	expect(notice()).not.toBe("Saving the draft…");
	expect(notice()).not.toBe("Saved to Drafts.");
});

test("replying to a message with a draft reply opens that draft", async () => {
	await press("\x1b[H");
	for (let i = 0;
		i < 20 && selected() !== "Notes on the Analytical Engine";
		i++) {
		await press("j");
	}

	expect(selected()).toBe("Notes on the Analytical Engine");
	await press("r");
	await until(() => document.querySelector(".compose"));
	expect(document.querySelector(".text").textContent).toContain(
		"**Bold** idea",
	);
	await press("\x1b");
	await until(() => !document.querySelector(".compose"));
	expect(notice()).not.toBe("Saved to Drafts.");
});

test("a draft reopens in the composer and saving it keeps one copy", async () => {
	await press("gd");
	await until(() =>
		document.querySelector(".titlebar .where").textContent === "Drafts");
	await until(() => rows().length === 1);
	expect(document.querySelector(".row .draft").textContent).toBe("Draft ");
	await press("\r");
	await until(() => document.querySelector(".compose"));
	const caret = session.term.window.getComputedStyle(document.activeElement);
	expect(caret.getPropertyValue("caret-shape")).toBe("bar");
	expect(caret.getPropertyValue("caret-color")).toBe("rgb(255, 215, 95)");
	expect(document.querySelector(".field input").value).toBe(
		"Re: Notes on the Analytical Engine",
	);
	expect(document.querySelector(".text").textContent).toContain(
		"**Bold** idea",
	);
	await press("\x1b");
	await until(() => !document.querySelector(".compose"));
	expect(notice()).not.toBe("Saving the draft…");
	await press("\r");
	await until(() => document.querySelector(".compose"));
	await press(" ok");
	await press("\x1b");
	await until(() => notice() === "Saved to Drafts.");
	await until(() => rows().length === 1);
});

test("sending a reopened draft removes it from Drafts", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	await press("\r");
	await until(() => document.querySelector(".compose"));
	await press("\x07");
	await until(() => delivered.length === 1);
	await until(() => notice().startsWith("Sent"));
	await press("gd");
	await until(() => rows().length === 0);
	delivered.length = 0;
	await press("gi");
	await until(() => rows().length === 10);
});

test("Ctrl+G delivers over SMTP, and g t shows it in Sent", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	await press("c");
	await until(() => document.querySelector(".compose"));
	await press("ada@example.com\t");
	await press("\t");
	await press("Loops\t");
	await press("They *work*.");
	await press("\x07");
	await until(() => delivered.length === 1);
	await until(() => rows().length === 10 && notice().startsWith("Sent"));
	expect(notice()).toBe("Sent to ada@example.com.");
	expect(delivered[0]).toContain("Subject: Loops");
	expect(delivered[0]).toContain("They *work*.");
	await press("gt");
	await until(() =>
		document.querySelector(".titlebar .where").textContent === "Sent");
	await until(() => rows().length === 2);
	expect(
		rows().map((row: any) => row.querySelector(".subject").textContent),
	).toContain("Loops");
	expect(document.querySelector(".side")).toBe(null);
	await press("h");
	const names = [...document.querySelectorAll(".side .item .name")].map(
		(el: any) => el.textContent,
	);
	expect(names).toEqual([
		"Inbox",
		"Drafts",
		"Sent",
		"Archive",
		"Junk",
		"Trash",
	]);
	await press("l");
});

test("? shows the keys and Esc hides them", async () => {
	await press("gi");
	await until(() => rows().length === 10);
	await press("?");
	expect(document.querySelector(".help").textContent).toContain("archive");
	await press("j");
	expect(selected()).toBe("Notes on the Analytical Engine");
	await press("\x1b");
	expect(document.querySelector(".help")).toBe(null);
});

test("! in Spam moves an email back to the Inbox", async () => {
	await press("gi");
	await until(() => rows().length === 10);
	await press("j");
	expect(selected()).toBe("Your receipt from Product Name");
	await press("!");
	await until(() =>
		rows().length === 9 && notice() === "Marked as spam. u undoes.");
	await press("g!");
	await until(() =>
		document.querySelector(".titlebar .where").textContent === "Junk");
	await until(() =>
		rows().some(
			(row: any) =>
				row.querySelector(".subject").textContent ===
			"Your receipt from Product Name",
		),
	);
	while (selected() !== "Your receipt from Product Name") {
		await press("j");
	}

	const count = rows().length;
	await press("!");
	await until(() =>
		rows().length === count - 1 && notice() === "Moved to Inbox. u undoes.");
	await press("u");
	await until(() =>
		rows().length === count && notice() === "Moved back to Junk.");
	await press("u");
	await until(() => notice() === "Moved back to Inbox.");
	await press("gi");
	await until(() => rows().length === 10);
	await press("\x1b[H");
	expect(selected()).toBe("Notes on the Analytical Engine");
});

test("u undoes archive, delete, move and unread in the list", async () => {
	const order = () =>
		Array.from(rows(), (row: any) => row.querySelector(".subject").textContent);
	const listed = order();
	await press("j");
	expect(selected()).toBe("Your receipt from Product Name");
	await press("e");
	await until(() => rows().length === 9 && notice() === "Archived. u undoes.");
	await press("u");
	await until(() => rows().length === 10 && notice() === "Unarchived.");
	expect(selected()).toBe("Your receipt from Product Name");
	expect(order()).toEqual(listed);
	await press("d");
	expect(document.querySelector(".prompt.confirm").textContent).toBe(
		"Move “Your receipt from Product Name” to Trash? y/n",
	);
	// The question is drawn over the status line, not under it.
	const bottom = document.querySelector(".prompt.confirm")
		.getBoundingClientRect().top;
	expect(
		document.elementFromPoint(CELL.width, bottom + 1)?.closest(".prompt"),
	).not.toBe(null);
	await press("n");
	expect(document.querySelector(".prompt.confirm")).toBe(null);
	expect(rows().length).toBe(10);
	await press("#");
	await press("y");
	await until(() => rows().length === 9);
	await press("u");
	await until(() => rows().length === 10);
	expect(notice()).toBe("Restored from Trash.");
	await press("v");
	await until(() => document.querySelector(".prompt input"));
	await press("drafts\r");
	await until(
		() => rows().length === 9 && notice() === "Moved to Drafts. u undoes.",
	);
	await press("u");
	await until(
		() => rows().length === 10 && notice() === "Moved back to Inbox.",
	);
	const unread = () => document.querySelectorAll(".row.unread").length;
	const before = unread();
	await press("I");
	await until(() => unread() !== before);
	await press("u");
	await until(() => unread() === before && notice() === "Marked unread again.");
	await press("u");
	await until(() => notice() === "Nothing to undo.");
	expect(rows().length).toBe(10);
});

test("u right after a delete still undoes it", async () => {
	const before = rows().length;
	await press("dyu");
	await until(() => notice() === "Restored from Trash.");
	await until(() => rows().length === before);
});

test("pressing e twice quickly archives two emails, not one twice", async () => {
	const subjects = () =>
		rows().map((row: any) => row.querySelector(".subject").textContent);
	const before = subjects();
	await press("ee");
	await until(() => rows().length === 8 && notice() === "Archived. u undoes.");
	const gone = before.filter(
		(subject: string) => !subjects().includes(subject),
	);
	expect(gone.length).toBe(2);
	await press("u");
	await until(() => rows().length === 9);
	await press("u");
	await until(() => rows().length === 10);
	expect(subjects().sort()).toEqual([...before].sort());
});

test("s stars a conversation, and u takes the star back", async () => {
	await until(() => rows().length === 10);
	const star = () =>
		document.querySelector(".row.selected .flag").textContent;
	const starred = async () => {
		const inbox = (await store.folders()).find((f) => f.role === "inbox")!;
		return (await store.list(inbox)).filter((each) => each.starred).length;
	};
	expect(star()).not.toBe("★");
	const plain = star();
	await press("s");
	await until(() => star() === "★" && notice() === "Starred.");
	await until(async () => await starred() === 1);
	await press("s");
	await until(() => star() === plain && notice() === "Unstarred.");
	await until(async () => await starred() === 0);
	await press("u");
	await until(() => star() === "★" && notice() === "Starred again.");
	await until(async () => await starred() === 1);
	await press("u");
	await until(() => star() === plain && notice() === "Unstarred again.");
	await until(async () => await starred() === 0);
});

test("x selects conversations, and the next key acts on all of them", async () => {
	const picked = () => document.querySelectorAll(".row.picked").length;
	const count = () => document.querySelector(".titlebar .count").textContent;
	await press("\x1b");
	await press("xx");
	await until(() => picked() === 2 && count() === "2 selected");
	await press("d");
	expect(document.querySelector(".prompt.confirm").textContent).toBe(
		"Move 2 conversations to Trash? y/n",
	);
	await press("n");
	expect(picked()).toBe(2);
	await press("k");
	await press("x");
	await until(() => picked() === 1 && count() === "1 selected");
	await press("x");
	await until(() => picked() === 2);
	await press("e");
	await until(() => rows().length === 8 && notice() === "Archived. u undoes.");
	expect(picked()).toBe(0);
	await press("u");
	await until(() => rows().length === 10);
	await press("2x");
	await until(() => picked() === 2);
	await press("\x1b");
	await until(() => picked() === 0);
	expect(rows().length).toBe(10);
});

test("Ctrl+C copies selected text and says so", async () => {
	await until(() => rows().length === 10);
	const subject = rows()[0].querySelector(".subject");
	const range = document.createRange();
	range.selectNodeContents(subject);
	const selection = session.term.window.getSelection()!;
	selection.removeAllRanges();
	selection.addRange(range);
	await press("\x03");
	await until(() => notice() === "Copied.");
	expect(copied).toEqual([subject.textContent]);
	selection.removeAllRanges();
});

test("Ctrl+R checks for new mail and say how much arrived", async () => {
	await press("\x12");
	await until(() => notice() === "No new mail.");
	const saved = await store.saveTo(
		".",
		new TextEncoder().encode(
			"From: Ada <ada@example.com>\r\nTo: you@example.com\r\nSubject: Fresh off the press\r\nDate: Wed, 30 Sep 2026 13:00:00 +0000\r\n\r\nNew.\r\n",
		),
		{seen: false},
	);
	await press("\x12");
	await until(() => notice() === "1 new email.");
	expect(rows().length).toBe(11);
	expect(
		rows().map((row: any) => row.querySelector(".subject").textContent),
	).toContain("Fresh off the press");
	await store.discard(saved);
	await press("\x12");
	await until(() => rows().length === 10);
});

test(":from add lets you send as another address, and replies use it", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	delivered.length = 0;
	await press(":from add Brian <brian@bikeshaving.example>");
	await press("\r");
	await until(() =>
		notice() === "You can send as Brian <brian@bikeshaving.example> now.");
	const saved = await store.saveTo(
		".",
		new TextEncoder().encode(
			"From: Ada <ada@example.com>\r\nTo: brian@bikeshaving.example\r\nSubject: To the alias\r\nDate: Wed, 30 Sep 2026 13:00:00 +0000\r\n\r\nHello.\r\n",
		),
		{seen: true},
	);
	await press("\x12");
	await until(() => rows().length === 11);
	await press("\x1b[H");
	for (let i = 0; i < 11 && selected() !== "To the alias"; i++) {
		await press("j");
	}

	expect(selected()).toBe("To the alias");
	await press("r");
	await until(() => document.querySelector(".compose"));
	const from = () => document.querySelector(".field.from .value").textContent;
	expect(from()).toBe("Brian <brian@bikeshaving.example>");
	for (let i = 0; i < 4; i++) {
		await press("\x1b[Z");
	}

	expect(document.activeElement.className).toBe("field from");
	expect(
		[...document.querySelectorAll(".suggest .pick")].map((el: any) =>
			el.textContent),
	).toEqual(["You <you@example.com>", "Brian <brian@bikeshaving.example>"]);
	await press("j");
	expect(from()).toBe("You <you@example.com>");
	await press("k");
	expect(from()).toBe("Brian <brian@bikeshaving.example>");
	await press("\x07");
	await until(() => delivered.length === 1);
	expect(delivered[0]).toContain("From: Brian <brian@bikeshaving.example>");
	expect(delivered[0]).toContain("To: Ada <ada@example.com>");
	await until(() => notice().startsWith("Sent"));
	delivered.length = 0;
	await store.discard(saved);
	await press("\x12");
	await until(() => rows().length === 10);
});

test(":from server sends one address through its own server, with the password asked for and kept", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	delivered.length = 0;
	await press(
		`:from server brian@bikeshaving.example 127.0.0.1:${aliasPort} relay-user`,
	);
	await press("\r");
	await until(() => document.querySelector(".prompt input[type=password]"));
	expect(document.querySelector(".prompt span").textContent).toBe(
		"Password for relay-user at 127.0.0.1: ",
	);
	await press("s3cret");
	await press("\r");
	await until(
		() =>
			notice() ===
		"Mail from brian@bikeshaving.example now goes through 127.0.0.1.",
	);
	expect(checked).toEqual([
		{host: "127.0.0.1", user: "relay-user", secret: "s3cret"},
	]);
	expect(secrets).toEqual([["relay-user@127.0.0.1", "s3cret"]]);
	const kept = (await readState(config.statePath!)).senders!;
	expect(kept["brian@bikeshaving.example"].host).toBe("127.0.0.1");
	expect(kept["brian@bikeshaving.example"].port).toBe(aliasPort);
	expect(kept["brian@bikeshaving.example"].passwordCommand).toContain(
		"relay-user@127.0.0.1",
	);
	config.senders!["brian@bikeshaving.example"].passwordCommand = "echo s3cret";

	await press("c");
	await until(() => document.querySelector(".compose"));
	await press("\x1b[Z");
	await until(() => document.activeElement.className === "field from");
	for (let i = 0;
		i < 3 &&
		!document
			.querySelector(".field.from .value")
			.textContent.includes("bikeshaving");
		i++) {
		await press("j");
	}

	expect(document.querySelector(".field.from .value").textContent).toBe(
		"Brian <brian@bikeshaving.example>",
	);
	await press("\t");
	await press("ada@example.com");
	await press("\t\t\t");
	await press("Through the relay");
	await press("\x07");
	await until(() => aliasDelivered.length === 1);
	expect(delivered).toEqual([]);
	expect(aliasDelivered[0].user).toBe("relay-user");
	expect(aliasDelivered[0].pass).toBe("s3cret");
	expect(aliasDelivered[0].raw).toContain(
		"From: Brian <brian@bikeshaving.example>",
	);
	await until(() => notice().startsWith("Sent"));

	await press(":from server brian@bikeshaving.example none");
	await press("\r");
	await until(() =>
		notice() === "Mail from brian@bikeshaving.example goes through 127.0.0.1.");
	expect((await readState(config.statePath!)).senders).toEqual({});
});

test("X unsubscribes from a list by email, after asking", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	delivered.length = 0;
	await press("\x1b[F");
	expect(selected()).toBe("[Shapelib] need some help");
	await press("\r");
	await until(() => document.querySelector(".headers .list"));
	expect(document.querySelector(".headers .list").textContent).toBe(
		"List: Shapelib DevelopmentX",
	);
	await press("X");
	await until(() => document.querySelector(".prompt.confirm"));
	expect(document.querySelector(".prompt.confirm").textContent).toBe(
		"Unsubscribe from Shapelib Development? This sends an email to shapelib-request@lists.example.org. y/n",
	);
	await press("n");
	expect(document.querySelector(".prompt.confirm")).toBe(null);
	await press("X");
	await until(() => document.querySelector(".prompt.confirm"));
	await press("y");
	await until(() => delivered.length === 1);
	await until(() => notice() === "Unsubscribed from Shapelib Development.");
	expect(delivered[0]).toContain("To: shapelib-request@lists.example.org");
	expect(delivered[0]).toContain("Subject: unsubscribe");
	delivered.length = 0;
	await press("q");
	await press("\x1b[H");
	await press("X");
	await until(() =>
		notice() === "This email has no unsubscribe link in its headers.");
});

test("O opens an email in Gmail's web app, or as an .eml in the mail app", async () => {
	opened.length = 0;
	await press("\x1b[F");
	expect(selected()).toBe("[Shapelib] need some help");
	await press("O");
	await until(() => notice() === "Opened in the mail app.");
	expect(opened[0].protocol).toBe("file:");
	const path = fileURLToPath(opened[0]);
	expect(path.endsWith("[Shapelib] need some help.eml")).toBe(true);
	expect(await readFile(path, "utf8")).toContain(
		"Subject: [Shapelib] need some help",
	);

	config.imap = {host: "imap.gmail.com", user: "ada@gmail.com"};
	try {
		await press("\r");
		await until(() => document.querySelector(".headers .list"));
		await press("O");
		await until(() => notice() === "Opened in Gmail.");
		expect(opened[1].href).toMatch(
			/^https:\/\/mail\.google\.com\/mail\/\?authuser=ada%40gmail\.com#(all|search)\//,
		);
		await press("q");
	} finally {
		config.imap = null;
	}
});

test("a reply to your sent email joins its conversation, and J and K walk it", async () => {
	const mail = (headers: string, body: string) =>
		new TextEncoder().encode(`${headers}\r\n\r\n${body}\r\n`);
	await store.saveTo(
		".",
		mail(
			"From: Isambard Brunel <brunel@example.com>\r\nTo: you@example.com\r\nSubject: Hinges\r\nMessage-ID: <hinge-1@example.com>\r\nDate: Tue, 1 Jan 2030 14:00:00 +0000",
			"Brass or iron for the hinges?",
		),
		{seen: true},
	);
	const sent = await store.saveTo(
		"Sent",
		mail(
			"From: You <you@example.com>\r\nTo: brunel@example.com\r\nSubject: Re: Hinges\r\nMessage-ID: <hinge-2@example.com>\r\nIn-Reply-To: <hinge-1@example.com>\r\nDate: Tue, 1 Jan 2030 15:00:00 +0000",
			"Brass, please.",
		),
		{seen: true},
	);
	await store.saveTo(
		".",
		mail(
			"From: Isambard Brunel <brunel@example.com>\r\nTo: you@example.com\r\nSubject: Re: Re: Hinges\r\nMessage-ID: <hinge-3@example.com>\r\nIn-Reply-To: <hinge-2@example.com>\r\nDate: Tue, 1 Jan 2030 16:00:00 +0000",
			"Brass it is.",
		),
		{seen: false},
	);
	await press("\x12");
	await until(() => rows().length === 11);
	await press("\x1b[H");
	expect(selected()).toBe("Re: Re: Hinges");
	const row = document.querySelector(".row.selected");
	expect(row.querySelector(".name").textContent).toBe("Brunel, me");
	expect(row.querySelector(".count").textContent).toBe("(3)");
	expect(row.classList.contains("unread")).toBe(true);
	const lines = () =>
		[...document.querySelectorAll(".pager .email > .headers")].map((el: any) =>
			`${el.parentElement.classList.contains("active") ? ">" : " "}${
				el.querySelector(".from").textContent
			}`);
	const headers =
		() => document.querySelector(".email.active .headers").textContent;
	const shown = () => [...document.querySelectorAll(".email.active mail-view")]
		.map((view: any) => view.shadowRoot.textContent).join("");
	await press("\r");
	await until(() => lines().length === 3);
	expect(lines()[2].startsWith(">")).toBe(true);
	await until(() =>
		document.querySelectorAll(".pager .email mail-view").length === 3);
	expect(headers()).toContain("Re: Re: Hinges");
	expect(shown()).toContain("Brass it is.");
	await press("K");
	await until(() => lines()[1].startsWith(">"));
	expect(headers()).toContain("You <you@example.com>");
	expect(shown()).toContain("Brass, please.");
	await press("r");
	await until(() => document.querySelector(".compose"));
	expect(document.querySelector(".compose").textContent)
		.toContain("brunel@example.com");
	await press("\x1b");
	await until(() => !document.querySelector(".compose"));
	await until(() => lines()[1].startsWith(">"));
	await press("J");
	await until(() => lines()[2].startsWith(">"));
	await press("K");
	await until(() => lines()[1].startsWith(">"));
	await press("K");
	await until(() => lines()[0].startsWith(">"));
	expect(document.querySelector(".email.active .headers .subject").textContent)
		.toBe("Hinges");
	await press("K");
	await until(() =>
		notice() === "This is the oldest email in the conversation.");
	await press("J");
	await until(() => lines()[1].startsWith(">"));
	document.querySelectorAll(".pager .email > .headers")[0].focus();
	await until(() => lines()[0].startsWith(">"));
	await press("n");
	await until(() => !headers().includes("Hinges"));
	await press("p");
	await until(() => headers().includes("Re: Re: Hinges"));
	await press("q");
	await until(() => rows().length === 11);
	await press("e");
	await until(() => rows().length === 10 && notice() === "Archived. u undoes.");
	await press("u");
	await until(() => rows().length === 11 && notice() === "Unarchived.");
	expect(selected()).toBe("Re: Re: Hinges");
	await press("e");
	await until(() => rows().length === 10 && notice() === "Archived. u undoes.");
	await store.discard(sent);
});

test("Enter shows the email's outline at once, and q leaves while it loads", async () => {
	const fresh = await store.saveTo(
		".",
		new TextEncoder().encode(
			"From: Mary Somerville <mary@example.com>\r\nTo: you@example.com\r\nSubject: Tides\r\nMessage-ID: <tides@example.com>\r\nDate: Wed, 2 Jan 2030 09:00:00 +0000\r\n\r\nThe moon, mostly.\r\n",
		),
		{seen: true},
	);
	await press("\x12");
	await until(() => rows().length === 11);
	await press("\x1b[H");
	expect(selected()).toBe("Tides");
	const read = store.read.bind(store);
	let release = () => {};
	const held = new Promise<void>((resolve) => release = resolve);
	store.read = async (id: string) => {
		await held;
		return read(id);
	};
	try {
		await press("\r");
		await until(() => document.querySelector(".skeleton"));
		expect(document.querySelector(".skeleton .subject").textContent)
			.toBe("Tides");
		expect(document.querySelector(".skeleton .from").textContent)
			.toBe("Mary Somerville");
		expect(document.querySelector(".skeleton .status").textContent)
			.toMatch(/^\S Opening…$/);
		const shine = () => [...document.querySelectorAll(".skeleton .bone")]
			.map((bone) => bone.getAttribute("style")).join();
		const before = shine();
		await until(() => shine() !== before);
		expect(document.querySelectorAll(".skeleton .bone").length)
			.toBeGreaterThan(1);
		await press("q");
		await until(() => rows().length === 11);
		release();
		await held;
		await frame(session.term);
		expect(document.querySelector(".email.active mail-view")).toBe(null);
		await press("\r");
		await until(() => document.querySelector(".email.active mail-view"));
		expect(document.querySelector(".skeleton")).toBe(null);
		expect(document.querySelector(".headers .from").textContent)
			.toBe("Mary Somerville <mary@example.com>");
		await press("q");
		await until(() => rows().length === 11);
	} finally {
		store.read = read;
		release();
		await store.discard(fresh);
	}
});

async function write(to: string, subject: string, body: string): Promise<void> {
	await press("c");
	await until(() => document.querySelector(".compose"));
	await press(`${to}\t`);
	await press("\t");
	await press(`${subject}\t`);
	await press(body);
	await press("\x07");
	await until(() => !document.querySelector(".compose"));
}

test("a reply is written inside its conversation, and Esc leaves the conversation as it was", async () => {
	await until(() => rows().length);
	await press("\r");
	await until(() => document.querySelector(".pager"));
	await press("r");
	await until(() => document.querySelector(".pager .compose"));
	expect(document.querySelector(".pager .headers .subject")).not.toBe(null);
	const top = (selector: string) =>
		document.querySelector(selector).getBoundingClientRect().top;
	expect(top(".field.from")).toBeLessThan(top(".field.subject"));
	expect(top(".pager .scroller")).toBeLessThan(top(".pager .dock"));
	const focused = () => {
		const el = document.activeElement;
		return el.dataset.name ?? el.className ?? el.localName;
	};
	expect(focused()).toBe("text");
	const expected = [
		...document.querySelector(".field.from[tabindex]") ? ["field from"] : [],
		"to",
		"cc",
		"",
		"text",
	];
	const order: string[] = [];
	for (let i = 0; i < expected.length; i++) {
		await press("\t");
		order.push(focused());
	}

	expect(order).toEqual(expected);
	await press("\x1b[Z");
	expect(document.activeElement.localName).toBe("input");
	await until(() =>
		document.querySelector(".pager .email.active mail-view"));
	await press("\x1b");
	await until(() => !document.querySelector(".compose"));
	expect(document.querySelector(".pager")).not.toBe(null);
	await press("q");
	await until(() => !document.querySelector(".pager"));
	expect(rows().length).toBeGreaterThan(0);
});

test("replying again while the draft saves opens that draft, not a new one", async () => {
	await press("\r");
	await until(() => document.querySelector(".pager"));
	const save = store.save.bind(store);
	let release = () => {};
	const held = new Promise<void>((resolve) => release = resolve);
	store.save = async (...args: Parameters<typeof save>) => {
		await held;
		return save(...args);
	};
	try {
		await press("r");
		await until(() => document.querySelector(".compose"));
		await press("Thinking it over");
		await press("\x1b");
		await until(() => document.querySelector(".draft-entry"));
		await press("r");
		await until(() => document.querySelector(".compose"));
		expect(document.querySelector(".text").textContent)
			.toContain("Thinking it over");
	} finally {
		store.save = save;
		release();
	}

	await until(() => notice() === "Saved to Drafts.");
	await press("\x1b");
	await until(() => document.querySelector(".pager"));
	await press("q");
	await until(() => !document.querySelector(".pager"));
});

test("a sent reply joins the open conversation at once, even when the server files it later", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	delivered.length = 0;
	const save = store.save.bind(store);
	store.save = (role, raw, messageId) =>
		role === "sent" ? Promise.resolve("") : save(role, raw, messageId);
	const who = () =>
		[...document.querySelectorAll(".pager .email > .headers .from")]
			.map((el: any) => el.textContent);
	try {
		await press("\r");
		await until(() => document.querySelector(".pager"));
		const before = who().length;
		await press("r");
		await until(() => document.querySelector(".compose"));
		await press("Agreed.");
		await press("\x07");
		await until(() => notice().startsWith("Sent to"));
		await until(() => document.querySelector(".pager"));
		await until(() => who().length === before + 1);
		const mine = who().findIndex((from) =>
			from === "me" || from.includes("you@example.com"));
		expect(mine).toBeGreaterThanOrEqual(0);
		await until(
			() =>
				document
					.querySelectorAll(".pager .email")[mine]
					.querySelector("mail-view")
					?.shadowRoot.textContent.includes("Agreed."),
		);
	} finally {
		store.save = save;
		config.smtp = null;
	}

	await press("q");
	await until(() => !document.querySelector(".pager"));
});

test("a reply draft stays in its conversation, opens again, and d deletes it", async () => {
	const entry = () => document.querySelector(".pager .draft-entry");
	await press("\r");
	await until(() => document.querySelector(".pager"));
	expect(entry()).toBe(null);
	await press("r");
	await until(() => document.querySelector(".compose"));
	await press("Let me think.");
	await press("\x1b");
	await until(entry);
	expect(entry().querySelector(".draft-text").textContent).toBe(
		"Let me think.",
	);
	await until(() => notice() === "Saved to Drafts.");
	await press("r");
	await until(() => document.querySelector(".compose"));
	expect(document.querySelector(".text").textContent).toContain(
		"Let me think.",
	);
	await press("\x1b");
	await until(entry);
	entry().focus();
	await press("d");
	await until(() => document.querySelector(".prompt.confirm"));
	await press("y");
	await until(() => !entry());
	expect(notice()).toBe("Draft deleted. u undoes.");
	await press("u");
	await until(entry);
	entry().focus();
	await press("d");
	await until(() => document.querySelector(".prompt.confirm"));
	await press("y");
	await until(() => !entry());
	await press("q");
	await until(() => !document.querySelector(".pager"));
});

test("Ctrl+G waits before sending, and u takes the email back", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	config.sendDelay = 1;
	delivered.length = 0;
	try {
		await write("ada@example.com", "Second thoughts", "Never mind.");
		expect(notice()).toBe("Ctrl+C/u cancel send · Ctrl+G send now");
		await press("u");
		await until(() => document.querySelector(".compose"));
		expect(notice()).toBe("Not sent.");
		expect(document.querySelector(".compose").textContent)
			.toContain("Never mind.");
		await new Promise((resolve) => setTimeout(resolve, 1200));
		expect(delivered.length).toBe(0);
		await press("\x07");
		await until(() => !document.querySelector(".compose"));
		expect(notice()).toBe("Ctrl+C/u cancel send · Ctrl+G send now");
		await until(() => delivered.length === 1);
		await until(() => notice() === "Sent to ada@example.com.");
		expect(delivered[0]).toContain("Subject: Second thoughts");
	} finally {
		config.sendDelay = 0;
	}
});

test("a waiting email counts down in the status line, and Ctrl+G sends it now", async () => {
	config.sendDelay = 60;
	delivered.length = 0;
	try {
		await write("ada@example.com", "No time to lose", "Go.");
		await until(() =>
			/^Sending in (60|59)s/.test(
				document.querySelector(".list-status .activity")?.textContent ?? "",
			));
		expect(
			[...document.querySelectorAll(".notice kbd")].map((key: any) =>
				key.textContent),
		).toEqual(["Ctrl+C", "u", "Ctrl+G"]);
		expect(delivered.length).toBe(0);
		await press("\x07");
		await until(() => delivered.length === 1);
		await until(() => notice() === "Sent to ada@example.com.");
		expect(document.querySelector(".activity .bar")).toBe(null);
		expect(delivered[0]).toContain("Subject: No time to lose");
	} finally {
		config.sendDelay = 0;
	}
});

test("a waiting email slides off the bottom of the screen until it sends", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	config.sendDelay = 2;
	delivered.length = 0;
	try {
		const top = () =>
			document.querySelector(".leaving")?.getBoundingClientRect().top;
		await write("ada@example.com", "Off it goes", "Bye.");
		await until(() => document.querySelector(".leaving"));
		expect(document.querySelector(".leaving").textContent)
			.toContain("Off it goes");
		const first = top();
		await until(() => top() > first);
		await until(() => delivered.length === 1);
		await until(() => !document.querySelector(".leaving"));

		// Long enough that u comes before it goes, on a slow machine too.
		config.sendDelay = 60;
		await write("ada@example.com", "Back it comes", "Wait.");
		await until(() => document.querySelector(".leaving"));
		await press("u");
		await until(() => document.querySelector(".compose"));
		expect(document.querySelector(".leaving")).toBe(null);
		terminal.send("\x1b");
		await until(() => notice() === "Saved to Drafts.");
		expect(document.querySelector(".compose")).toBe(null);
	} finally {
		config.sendDelay = 0;
	}
});

test("Ctrl+C takes back a waiting email and keeps riposte open", async () => {
	config.sendDelay = 60;
	delivered.length = 0;
	try {
		await write("ada@example.com", "Wait, no", "Not yet.");
		await until(() => notice() === "Ctrl+C/u cancel send · Ctrl+G send now");
		await press("\x03");
		await until(() => document.querySelector(".compose"));
		expect(notice()).toBe("Not sent.");
		expect(document.querySelector(".compose").textContent)
			.toContain("Not yet.");
		expect(document.querySelector(".list-status .activity")).toBe(null);
		expect(delivered.length).toBe(0);
		terminal.send("\x1b");
		await until(() => notice() === "Saved to Drafts.");
	} finally {
		config.sendDelay = 0;
	}
});

test("Ctrl+T attaches a file by its path, and the email asks before going without one it mentions", async () => {
	delivered.length = 0;
	await writeFile(join(root, "notes.txt"), "hello");
	await writeFile(join(root, "other.csv"), "a,b");
	await press("c");
	await until(() => document.querySelector(".compose"));
	await press("ada@example.com\t");
	await press("\t");
	await press("Files\t");
	await press("The notes are attached.");
	await press("\x07");
	await until(() => document.querySelector(".prompt.confirm"));
	expect(document.querySelector(".prompt.confirm").textContent).toBe(
		"You mention an attachment, but nothing is attached. Send anyway? y/n",
	);
	expect(delivered.length).toBe(0);
	await press("n");
	expect(document.querySelector(".prompt.confirm")).toBe(null);
	expect(document.querySelector(".compose").textContent)
		.toContain("The notes are attached.");
	expect(document.querySelector(".field.attach")).toBe(null);
	await press("\x14");
	await until(() => document.activeElement.closest(".field.attach"));
	const input = document.querySelector(".field.attach input");

	// It starts in the folder riposte started in, the repository here.
	await until(() => document.querySelector(".compose .suggest .pick"));
	expect(input.value).toBe("");
	expect(
		[...document.querySelectorAll(".compose .suggest .pick")].map((el: any) =>
			el.textContent),
	).toContain("bin/");
	await press(`${root}/no`);
	await until(() => document.querySelector(".compose .suggest .pick"));
	expect(
		[...document.querySelectorAll(".compose .suggest .pick")].map((el: any) =>
			el.textContent),
	).toEqual(["notes.txt"]);
	await press("\t");
	await until(() => document.querySelector(".field.attach .chip"));
	expect(document.querySelector(".field.attach .chip").textContent.trim())
		.toBe("notes.txt 5 B");
	expect(input.value).toBe("");
	await press("\x14");
	await until(() => input.value === `${root}/`);
	await press("other.csv\r");
	await until(() =>
		document.querySelectorAll(".field.attach .chip").length === 2);
	expect(input.value).toBe("");
	await press("\x7f");
	expect(document.querySelector(".field.attach .chip.picked").textContent)
		.toContain("other.csv");
	await press("\x7f");
	await until(() =>
		document.querySelectorAll(".field.attach .chip").length === 1);

	// Tab goes through it like any field, and attaches nothing on the way.
	for (const keys of ["\t", "\x1b[Z", "\x1b[Z", "\t", "\t"]) {
		await press(keys);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(document.querySelector(".compose .suggest")).toBe(null);
	}

	expect(document.activeElement.closest(".text")).not.toBe(null);
	expect(input.value).toBe("");
	expect(document.querySelectorAll(".field.attach .chip").length).toBe(1);
	await press("\x07");
	await until(() => delivered.length === 1);
	const message = await readMessage(new TextEncoder().encode(delivered[0]));
	expect(
		message.attachments!.map((file) =>
			[file.filename, new TextDecoder().decode(file.content)]),
	).toEqual([["notes.txt", "hello"]]);
	// The server has it before riposte hears back and says so.
	await until(() => notice() === "Sent to ada@example.com.");
});

test(":signature keeps a signature, and new emails start with it", async () => {
	await press(":signature\r");
	await until(() => document.querySelector(".compose"));
	expect(document.querySelector(".compose .subject input").value).toBe(
		"Signature for you@example.com",
	);
	await press("\t\t\t");
	await press("Ada, *Analyst*");
	await press("\x13");
	expect(notice()).toBe("Signature kept for you@example.com.");
	expect(document.querySelector(".compose")).not.toBe(null);
	await press("\x1b");
	await until(() => !document.querySelector(".compose"));
	expect(notice()).toBe("Signature kept for you@example.com.");
	expect(config.signatures).toEqual({"you@example.com": "Ada, *Analyst*"});
	const kept = (await readState(config.statePath!)).signatures;
	expect(kept).toEqual({"you@example.com": "Ada, *Analyst*"});
	const drafts = document.querySelectorAll(".row .draft").length;
	await press("c");
	await until(() => document.querySelector(".compose"));
	expect(document.querySelector(".compose .text").parentElement.value).toBe(
		"\n\nAda, *Analyst*\n",
	);
	await press("\x1b");
	await until(() => !document.querySelector(".compose"));
	expect(document.querySelectorAll(".row .draft").length).toBe(drafts);
	await press(":signature none\r");
	await until(() => notice() === "No signature for you@example.com now.");
	expect(config.signatures).toEqual({});
});

test("q sends what is waiting before it quits", async () => {
	config.sendDelay = 60;
	delivered.length = 0;
	await write("ada@example.com", "On the way out", "Bye.");
	expect(notice()).toBe("Ctrl+C/u cancel send · Ctrl+G send now");
	expect(delivered.length).toBe(0);
	terminal.send("\x11");
	await session.closed;
	expect(delivered.length).toBe(1);
	expect(delivered[0]).toContain("Subject: On the way out");
});

afterAll(async () => {
	for (const each of [server, aliasServer]) {
		await new Promise<void>((resolve) => each.close(() => resolve()));
	}
});
