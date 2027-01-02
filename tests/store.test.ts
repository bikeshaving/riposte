import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import hoodiecrow from "hoodiecrow-imap";
import {ImapFlow} from "imapflow";
import MailComposer from "nodemailer/lib/mail-composer";

import {newestCopies} from "../src/app.tsx";
import type {Config} from "../src/config.ts";
import {FakeIMAPStore} from "../src/demo.ts";
import {IMAPStore} from "../src/imap.ts";
import {openApp} from "../src/start.tsx";
import {
	buildThreads,
	type Folder,
	type Store,
	type Summary,
} from "../src/store.ts";
import {CELL, FakeTerminal, type} from "./terminal.ts";

function raw(n: number): string {
	const date = new Date(Date.UTC(2026, 0, 1) + n * 3_600_000).toUTCString();
	return [
		"From: Ada <ada@example.com>",
		"To: you@example.com",
		`Subject: Message ${n}`,
		`Date: ${date}`,
		`Message-ID: <m${n}@example.com>`,
		...n === 30 ? ["In-Reply-To: <m1@example.com>"] : [],
		"",
		`Body ${n}`,
		"",
	].join("\r\n");
}

interface Server {
	port: number;
	raw: any;
	close(): Promise<void>;
}

async function serve(count: number): Promise<Server> {
	const server = hoodiecrow({
		plugins: ["ID", "IDLE", "UIDPLUS", "MOVE", "SPECIAL-USE", "ENABLE"],
		storage: {
			INBOX: {
				messages: Array.from(
					{length: count},
					(_, i) => ({raw: raw(i + 1), flags: i % 2 ? ["\\Seen"] : []}),
				),
			},
			"": {
				folders: {
					Archive: {"special-use": "\\Archive"},
					Drafts: {"special-use": "\\Drafts"},
				},
			},
		},
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.server ?? server).address().port as number;
	return {
		port,
		raw: server,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

async function withCache<T>(fn: (path: string) => Promise<T>): Promise<T> {
	const dir = await mkdtemp(join(tmpdir(), "riposte-cache-"));
	try {
		return await fn(join(dir, "cache.db"));
	} finally {
		await rm(dir, {recursive: true, force: true});
	}
}

function storeFor(port: number, cache: string): IMAPStore {
	return new IMAPStore(
		{
			host: "127.0.0.1",
			port,
			secure: false,
			user: "testuser",
			passwordCommand: "echo testpass",
		},
		{cache},
	);
}

async function other(port: number): Promise<ImapFlow> {
	const client = new ImapFlow({
		host: "127.0.0.1",
		port,
		secure: false,
		auth: {user: "testuser", pass: "testpass"},
		logger: false,
	});
	await client.connect();
	return client;
}

const subjects = (list: Array<{subject: string}>) =>
	list.map((summary) => summary.subject);

test("lists page through older mail and come back from the cache", async () => {
	const server = await serve(30);
	try {
		await withCache(async (path) => {
			const store = storeFor(server.port, path);
			const [inbox] = await store.folders();
			const first = await store.list(inbox, {limit: 10});
			expect(subjects(first)).toEqual(
				Array.from({length: 10}, (_, i) => `Message ${30 - i}`),
			);
			const more = await store.list(inbox, {limit: 25});
			expect(more.length).toBe(25);
			expect(more[24].subject).toBe("Message 6");
			await store.close();

			await server.close();
			const offline = storeFor(server.port, path);
			const cached = await offline.list(inbox, {limit: 25});
			expect(subjects(cached)).toEqual(subjects(more));
			expect(cached[0].seen).toBe(true);
			expect(cached[1].seen).toBe(false);
			await offline.close();
		});
	} finally {
		await server.close().catch(() => undefined);
	}
});

test("a reply's older emails come from the cache when the list stops short of them", async () => {
	const server = await serve(30);
	try {
		await withCache(async (path) => {
			const store = storeFor(server.port, path);
			const [inbox] = await store.folders();
			await store.list(inbox, {limit: 30});
			const first = await store.list(inbox, {limit: 10});
			expect(subjects(first)).not.toContain("Message 1");
			const kin = await store.relatives(first);
			expect(subjects(kin)).toEqual(["Message 1"]);
			await store.close();
		});
	} finally {
		await server.close().catch(() => undefined);
	}
});

test("an email opened once opens again after a restart, without the server", async () => {
	const server = await serve(3);
	try {
		await withCache(async (path) => {
			const store = storeFor(server.port, path);
			const [inbox] = await store.folders();
			const [newest] = await store.list(inbox);
			await store.read(newest.id);
			await new Promise((resolve) => setTimeout(resolve, 50));
			await store.close();

			await server.close();
			const offline = storeFor(server.port, path);
			const source = new TextDecoder().decode(await offline.read(newest.id));
			expect(source).toContain("Body 3");
			await offline.close();
		});
	} finally {
		await server.close().catch(() => undefined);
	}
});

test("a sync picks up new, read and deleted mail", async () => {
	const server = await serve(5);
	try {
		await withCache(async (path) => {
			const store = storeFor(server.port, path);
			try {
				const [inbox] = await store.folders();
				expect((await store.list(inbox, {limit: 10})).length).toBe(5);

				const client = await other(server.port);
				await client.append("INBOX", raw(6), []);
				const lock = await client.getMailboxLock("INBOX");
				try {
					await client.messageFlagsAdd("1", ["\\Seen"]);
					await client.messageDelete("2");
				} finally {
					lock.release();
				}

				await client.logout();
				expect(await store.sync(inbox, 10)).toBe(true);
				const list = await store.list(inbox, {limit: 10});
				expect(subjects(list)).toEqual([
					"Message 6",
					"Message 5",
					"Message 4",
					"Message 3",
					"Message 1",
				]);
				expect(list[4].seen).toBe(true);
				expect(await store.sync(inbox, 10)).toBe(false);
			} finally {
				await store.close();
			}
		});
	} finally {
		await server.close();
	}
});

test("search finds mail by sender, subject or text, newest first", async () => {
	const server = await serve(12);
	try {
		await withCache(async (path) => {
			const store = storeFor(server.port, path);
			try {
				const [inbox] = await store.folders();
				const found = await store.search("Body 1", inbox);
				expect(found.folder.path).toBe("INBOX");
				expect(subjects(found.results)).toEqual([
					"Message 12",
					"Message 11",
					"Message 10",
					"Message 1",
				]);
				expect((await store.search("nothing like this", inbox)).results)
					.toEqual([]);
			} finally {
				await store.close();
			}
		});
	} finally {
		await server.close();
	}
});

test("a saved draft is in the cached list at once, as one copy", async () => {
	const server = await serve(1);
	try {
		await withCache(async (path) => {
			const store = storeFor(server.port, path);
			try {
				const drafts = (await store.folders())
					.find((folder) => folder.role === "drafts")!;
				expect(await store.list(drafts)).toEqual([]);
				const draft = (subject: string) =>
					new TextEncoder().encode(
						[
							"From: you@example.com",
							"To: ada@example.com",
							`Subject: ${subject}`,
							"Date: Thu, 1 Jan 2026 12:00:00 +0000",
							"In-Reply-To: <m1@example.com>",
							"Message-ID: <plans@example.com>",
							"",
							"Soon.",
							"",
						].join("\r\n"),
					);
				const first = await store.save(
					"drafts",
					draft("Plans"),
					"<plans@example.com>",
				);
				const listed = await store.list(drafts);
				expect(listed.map((summary) => summary.id)).toEqual([first]);
				expect(listed[0].inReplyTo).toBe("<m1@example.com>");
				const second = await store.save(
					"drafts",
					draft("Better plans"),
					"<plans@example.com>",
				);
				expect(
					(await store.list(drafts)).map((summary) =>
						[summary.id, summary.subject]),
				).toEqual([[second, "Better plans"]]);
			} finally {
				await store.close();
			}
		});
	} finally {
		await server.close();
	}
});

test("old copies of a draft go even when the server's search misses them", async () => {
	const server = await serve(1);
	try {
		await withCache(async (path) => {
			const store = storeFor(server.port, path);
			try {
				const drafts = (await store.folders())
					.find((folder) => folder.role === "drafts")!;
				await store.list(drafts);
				const client = await store.connect();
				client.search = async () => [];
				const draft = (body: string) =>
					new TextEncoder().encode(
						[
							"From: you@example.com",
							"To: ada@example.com",
							"Subject: Plans",
							"Message-ID: <lagging@example.com>",
							"",
							body,
							"",
						].join("\r\n"),
					);
				await store.save("drafts", draft("One"), "<lagging@example.com>");
				await store.save("drafts", draft("Two"), "<lagging@example.com>");
				const kept = await store.save(
					"drafts",
					draft("Three"),
					"<lagging@example.com>",
				);
				expect((await store.list(drafts)).map((summary) => summary.id))
					.toEqual([kept]);
				const fresh = storeFor(server.port, `${path}.fresh`);
				const [freshDrafts] = (await fresh.folders())
					.filter((folder) => folder.role === "drafts");
				expect((await fresh.list(freshDrafts)).length).toBe(1);
				await store.discardDraft("<lagging@example.com>");
				expect((await fresh.list(freshDrafts, {limit: 200})).length).toBe(1);
				await fresh.sync(freshDrafts, 200);
				expect((await fresh.list(freshDrafts)).length).toBe(0);
				await fresh.close();
			} finally {
				await store.close();
			}
		});
	} finally {
		await server.close();
	}
});

test("a mail check that stalls gives up, and the next one reconnects", async () => {
	const server = await serve(3);
	await withCache(async (path) => {
		const store = storeFor(server.port, path);
		store.readTimeout = 200;
		try {
			const inbox = (await store.folders()).find((f) => f.role === "inbox")!;
			expect((await store.list(inbox)).length).toBe(3);
			const handler = server.raw.getCommandHandler("NOOP");
			server.raw.setCommandHandler("NOOP", () => undefined);
			await expect(store.sync(inbox, 200)).rejects.toThrow("stopped answering");
			server.raw.setCommandHandler("NOOP", handler);
			expect(await store.sync(inbox, 200)).toBe(false);
		} finally {
			await store.close();
		}
	});
	await server.close();
});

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
		expect(document.querySelector(".notice").textContent)
			.toBe("Saving to Drafts…");
		expect(document.querySelector(".list-status .activity")).toBe(null);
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

let next = 0;

function mail(fields: Partial<Summary> & {day: number}): Summary {
	const {day, ...rest} = fields;
	return {
		id: `m${next++}`,
		from: "Someone",
		subject: "",
		date: new Date(Date.UTC(2026, 9, day)),
		seen: true,
		...rest,
	};
}

test("a reply to a sent email joins it, even with only In-Reply-To", () => {
	const asked = mail({day: 1, messageId: "<a@x>"});
	const answered = mail({day: 2, messageId: "<b@x>", inReplyTo: "<a@x>"});
	const back = mail({day: 3, messageId: "<c@x>", inReplyTo: "<B@X>"});
	const other = mail({day: 4, messageId: "<d@x>"});
	const threads = buildThreads([back, asked, other], [answered]);
	expect(threads.map((thread) => thread.messages)).toEqual([
		[other],
		[asked, answered, back],
	]);
	expect(threads[1].here).toEqual([back, asked]);
	expect(threads[1].latest).toBe(back);
});

test("References join replies whose parent never arrived", () => {
	const one = mail({day: 1, messageId: "<1@x>", references: ["<0@x>"]});
	const two = mail({
		day: 2,
		messageId: "<2@x>",
		inReplyTo: "<1.5@x>",
		references: ["<0@x>", "<1.5@x>"],
	});
	expect(buildThreads([one, two], []).length).toBe(1);
});

test("a server's thread id joins mail with no reply headers", () => {
	const one = mail({day: 1, messageId: "<1@x>", threadId: "77"});
	const two = mail({day: 2, messageId: "<2@x>", threadId: "77"});
	const three = mail({day: 3, messageId: "<3@x>", threadId: "78"});
	expect(buildThreads([one, two, three], []).map((t) => t.messages.length))
		.toEqual([1, 2]);
});

test("conversations without mail in this folder are left out, and copies count once", () => {
	const mine = mail({day: 1, messageId: "<1@x>"});
	const copy = {...mine, id: "copy"};
	const elsewhere = mail({day: 2, messageId: "<2@x>"});
	const threads = buildThreads([mine], [copy, elsewhere]);
	expect(threads.length).toBe(1);
	expect(threads[0].messages).toEqual([mine]);
});

test("a conversation with your reply sorts by your reply's date", () => {
	const old = mail({day: 1, messageId: "<1@x>"});
	const middle = mail({day: 5, messageId: "<2@x>"});
	const reply = mail({day: 9, messageId: "<3@x>", inReplyTo: "<1@x>"});
	expect(buildThreads([old, middle], [reply]).map((t) => t.here[0]))
		.toEqual([old, middle]);
});
