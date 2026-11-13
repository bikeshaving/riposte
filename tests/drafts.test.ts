import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import MailComposer from "nodemailer/lib/mail-composer";

import {newestCopies} from "../src/app.tsx";
import type {Config} from "../src/config.ts";
import {FakeIMAPStore} from "../src/fakeimap.ts";
import {openApp} from "../src/start.tsx";
import type {Folder, Store} from "../src/store.ts";
import {CELL, FakeTerminal, type} from "./terminal.ts";

const config: Config = {from: "you@example.com", smtp: null, imap: null};

interface Slow {
	store: Store;
	saves: string[];
	finish(): void;
}

function slowStore(fail = false): Slow {
	const saves: string[] = [];
	let finish = () => {};
	const store: Store = {
		name: "slow drafts",
		folders: async (): Promise<Folder[]> => [
			{name: "Inbox", path: "INBOX", role: "inbox"},
			{name: "Drafts", path: "Drafts", role: "drafts"},
		],
		list: async () => [],
		read: async () => new Uint8Array(),
		setSeen: async (id) => id,
		move: async () => null,
		save: (role) => new Promise((resolve, reject) => {
			finish = () => {
				if (fail) {
					reject(new Error("The server said no."));
				} else {
					saves.push(role);
					resolve(`draft-${saves.length}`);
				}
			};
		}),
		discard: async () => undefined,
		close: async () => undefined,
	};
	return {store, saves, finish: () => finish()};
}

async function open(
	store: Store,
): Promise<{
	terminal: FakeTerminal;
	session: Awaited<ReturnType<typeof openApp>>;
	document: any;
	until(check: () => unknown): Promise<void>;
	escape(): Promise<void>;
}> {
	const terminal = new FakeTerminal({cols: 60, rows: 12});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	const escape = async () => {
		terminal.send("\x1b");
		await new Promise((resolve) => setTimeout(resolve, 60));
		await press("");
	};
	await until(() => document.querySelector(".titlebar .where").textContent);
	await press("c");
	await until(() => document.querySelector(".compose"));
	await press("ada@example.com");
	return {terminal, session, document, until, escape};
}

test("Esc closes the composer at once and pressing it again saves only once", async () => {
	const {store, saves, finish} = slowStore();
	const {terminal, session, document, until, escape} = await open(store);
	try {
		await escape();
		expect(document.querySelector(".compose")).toBe(null);
		expect(
			document.querySelector(".list-status .activity").textContent,
		).toContain("Saving draft");
		const glowing = () =>
			document.querySelector(".titlebar").getAttribute("style") ?? "";
		expect(glowing()).toContain("linear-gradient");
		await escape();
		await escape();
		finish();
		await until(
			() => document.querySelector(".notice").textContent ===
				"Saved to Drafts.",
		);
		expect(glowing()).toBe("");
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(saves).toEqual(["drafts"]);
	} finally {
		terminal.send("\x11");
		await session.closed;
	}
});

test("a draft that fails to save comes back in the composer", async () => {
	const {store, finish} = slowStore(true);
	const {session, document, until, escape} = await open(store);
	try {
		await escape();
		expect(document.querySelector(".compose")).toBe(null);
		finish();
		await until(() => document.querySelector(".compose"));
		expect(document.querySelector(".recipients").parentElement.value).toBe(
			"ada@example.com, \n",
		);
		await until(() =>
			document.querySelector(".notice").textContent === "The server said no.");
	} finally {
		await session.term.dispose();
	}
});

test("a reply drafted to your own email marks its conversation, and Drafts marks every draft", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-drafts-"));
	const store = await FakeIMAPStore.start();
	const mail = async (fields: Record<string, string>) =>
		new MailComposer({text: "Hello.", ...fields}).compile().build();
	await store.saveTo(
		".",
		await mail({
			from: "Charles Babbage <babbage@example.com>",
			to: "Ada Lovelace <ada@example.com>",
			subject: "Cards",
			messageId: "<cards@example.com>",
			date: new Date(Date.now() - 2 * 86_400_000).toUTCString(),
		}),
	);
	await store.saveTo(
		"Sent",
		await mail({
			from: "Ada Lovelace <ada@example.com>",
			to: "Charles Babbage <babbage@example.com>",
			subject: "Re: Cards",
			messageId: "<reply@example.com>",
			inReplyTo: "<cards@example.com>",
			references: "<cards@example.com>",
			date: new Date(Date.now() - 86_400_000).toUTCString(),
		}),
	);
	await store.saveTo(
		"Drafts",
		await mail({
			from: "Ada Lovelace <ada@example.com>",
			to: "Charles Babbage <babbage@example.com>",
			subject: "Re: Cards",
			messageId: "<follow-up@example.com>",
			inReplyTo: "<reply@example.com>",
			references: "<cards@example.com> <reply@example.com>",
		}),
	);
	const ada: Config = {
		from: "Ada Lovelace <ada@example.com>",
		smtp: null,
		imap: null,
		statePath: join(root, "riposte.db"),
	};
	const terminal = new FakeTerminal({cols: 100, rows: 30});
	const session = await openApp(store, ada, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 300 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	const label = () => document.querySelector(".row .draft")?.textContent;

	await until(() => label() === "Draft");
	await type(terminal, session.term, "gd");
	await until(() =>
		document.querySelector(".titlebar .where").textContent === "Drafts");
	await until(() => label() === "Draft ");
	terminal.send("\x11");
	await session.closed;
});

test("Drafts shows only the newest copy of a draft while an old one waits to be removed", () => {
	const copy = (id: string, messageId: string, hour: number) => ({
		id,
		from: "me",
		subject: "Plans",
		date: new Date(2026, 9, 1, hour),
		seen: true,
		messageId,
		inReplyTo: "",
	});
	const older = copy("1", "<plans@example.com>", 9);
	const newer = copy("2", "<plans@example.com>", 10);
	const other = copy("3", "<other@example.com>", 8);
	expect(newestCopies([older, newer, other])).toEqual([newer, other]);
	expect(newestCopies([newer, older])).toEqual([newer]);
});
