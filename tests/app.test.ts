import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import {SMTPServer} from "smtp-server";

import type {Config} from "../src/config.ts";
import {writeDemo} from "../src/demo.ts";
import {LocalStore} from "../src/mailbox.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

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

const root = await mkdtemp(join(tmpdir(), "riposte-app-"));
const store = new LocalStore(root);
await writeDemo(store, Date.parse("2026-09-29T12:00:00Z"));
const config: Config = {
	from: "You <you@example.com>",
	maildir: root,
	remote: false,
	smtp: null,
	imap: null,
	bindings: {mailbox: {}, message: {}},
};
const terminal = new FakeTerminal({cols: 100, rows: 30});
const session = await openApp(store, config, {
	transport: terminal.transport,
	cellSize: CELL,
});
const document = session.term.document as any;

async function until(check: () => unknown): Promise<void> {
	for (let i = 0; i < 300 && !check(); i++) {
		await new Promise((resolve) => setTimeout(resolve, 10));
	}

	expect(!!check()).toBe(true);
}

const press = (keys: string) => type(terminal, session.term, keys);
const rows = () => [...document.querySelectorAll(".row")];
const selected =
	() => document.querySelector(".row.selected .subject").textContent;
const notice = () => document.querySelector(".notice").textContent;

test("the inbox lists the demo mail, newest first", async () => {
	await until(() => rows().length === 11);
	expect(selected()).toBe("Notes on the Analytical Engine");
	expect(document.querySelectorAll(".row.unread").length).toBe(3);
	expect(document.querySelector(".titlebar").textContent).toContain(
		"3 unread · 11",
	);
});

test("j, counts and G move the selection", async () => {
	await press("j");
	expect(selected()).toBe("Your receipt from Product Name");
	await press("3j");
	expect(selected()).toBe("Invoice Invoice Id");
	await press("G");
	expect(selected()).toBe("[Shapelib] need some help");
	await press("gg");
	expect(selected()).toBe("Notes on the Analytical Engine");
});

test("Enter opens a message and marks it read; q goes back", async () => {
	await press("\r");
	await until(() => document.querySelector("mail-view"));
	const view = document.querySelector("mail-view");
	expect(view.shadowRoot.textContent).toContain("Analytical Engine weaves");
	expect(document.querySelector(".headers").textContent).toContain(
		"Ada Lovelace",
	);
	await press("q");
	await until(() => rows().length === 11);
	expect(document.querySelector(".titlebar").textContent).toContain(
		"2 unread · 11",
	);
});

test("/ filters the list and Esc clears it", async () => {
	await press("/");
	await until(() => document.querySelector(".prompt input"));
	await press("postmark");
	expect(rows().length).toBe(3);
	await press("\r");
	expect(document.querySelector(".prompt")).toBe(null);
	expect(rows().length).toBe(3);
	await press("\x1b");
	await until(() => rows().length === 11);
});

test("r replies in Markdown with a live preview", async () => {
	await press("r");
	await until(() => document.querySelector(".compose"));
	const inputs = [...document.querySelectorAll(".field input")];
	expect(inputs[0].value).toBe("Ada Lovelace <ada@example.com>");
	expect(inputs[2].value).toBe("Re: Notes on the Analytical Engine");
	expect(document.activeElement.className).toBe("text");
	await press("**Bold** idea");
	const text = document.querySelector(".text");
	expect(text.firstElementChild.textContent).toBe("**Bold** idea");
	expect(text.textContent).not.toContain("r**Bold**");
	const preview = document.querySelector(".preview mail-view").shadowRoot;
	await until(() => {
		const strong = preview.querySelector("strong");
		return strong && strong.textContent === "Bold";
	});
	expect(preview.querySelector("blockquote")).not.toBe(null);
});

test("Esc leaves insert mode; u undoes", async () => {
	await press("\x1b");
	expect(document.querySelector(".compose .mode").textContent).toContain(
		"NORMAL",
	);
	await press("u");
	expect(
		document.querySelector(".text").firstElementChild.textContent,
	).not.toContain("idea");
	await press("\x12");
	expect(document.querySelector(".text").firstElementChild.textContent).toBe(
		"**Bold** idea",
	);
});

test(":send without SMTP refuses, and :w saves a draft", async () => {
	await press(":send\r");
	await until(() => document.querySelector(".prompt.notice"));
	expect(document.querySelector(".prompt.notice").textContent).toContain(
		"No SMTP server",
	);
	expect(document.querySelector(".compose")).not.toBe(null);
	await press(":wq\r");
	await until(() => rows().length === 11 && notice() === "Saved to Drafts.");
	expect(document.querySelector(".titlebar").textContent).toContain("Drafts");
});

test(":q in a changed draft asks for !", async () => {
	await press("c");
	await until(() => document.querySelector(".compose"));
	expect(document.activeElement.tagName).toBe("INPUT");
	await press("someone@example.com");
	await press("\x1b");
	await press(":q\r");
	await until(() => document.querySelector(".prompt.notice"));
	expect(document.querySelector(".prompt.notice").textContent).toContain("E37");
	await press(":q!\r");
	await until(() => rows().length === 11);
});

test(":send delivers over SMTP and files the message in Sent", async () => {
	config.smtp = {host: "127.0.0.1", port, secure: false};
	await press("c");
	await until(() => document.querySelector(".compose"));
	await press("ada@example.com\t");
	await press("\t");
	await press("Loops\t");
	await press("They *work*.");
	await press("\x1b");
	await press(":send\r");
	await until(() => delivered.length === 1);
	await until(() => rows().length === 11 && notice().startsWith("Sent"));
	expect(notice()).toBe("Sent to ada@example.com.");
	expect(delivered[0]).toContain("Subject: Loops");
	expect(delivered[0]).toContain("They *work*.");
	await press("2gt");
	await until(
		() => document.querySelector(".folder.current").textContent === "Sent",
	);
	await until(() => rows().length === 1);
	expect(selected()).toBe("Loops");
	const names = [...document.querySelectorAll(".folder")].map(
		(el: any) => el.textContent,
	);
	expect(names).toEqual(["Inbox", "Drafts", "Sent"]);
});

test("u undoes archive, delete and unread in the list", async () => {
	await press(":cd inbox\r");
	await until(() => rows().length === 11);
	await press("j");
	expect(selected()).toBe("Your receipt from Product Name");
	await press("a");
	await until(() => rows().length === 10 && notice() === "Archived.");
	await press("u");
	await until(() => rows().length === 11 && notice() === "Unarchived.");
	expect(selected()).toBe("Your receipt from Product Name");
	await press("dd");
	await until(() => rows().length === 10);
	await press("u");
	await until(() => rows().length === 11);
	expect(notice()).toBe("Restored from Trash.");
	const unread = () => document.querySelectorAll(".row.unread").length;
	const before = unread();
	await press("U");
	await until(() => unread() !== before);
	await press("u");
	await until(() => unread() === before);
	await press("u");
	await until(() => notice() === "Nothing to undo.");
	expect(rows().length).toBe(11);
});

test("q quits", async () => {
	terminal.send("q");
	await session.closed;
	await new Promise<void>((resolve) => server.close(() => resolve()));
});
