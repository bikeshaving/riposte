import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import hoodiecrow from "hoodiecrow-imap";
import {ImapFlow} from "imapflow";

import type {Config} from "../src/config.ts";
import {
	IMAPStore,
	parseReferences,
	Pool,
	savesSentItself,
} from "../src/imap.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

function raw(
	subject: string,
	date: string,
	from = "Ada <ada@example.com>",
): string {
	return [
		`From: ${from}`,
		"To: you@example.com",
		`Subject: ${subject}`,
		`Date: ${date}`,
		`Message-ID: <${subject.replace(/\W/g, "")}@example.com>`,
		"Content-Type: text/html; charset=utf-8",
		"",
		`<p>${subject}</p>`,
		"",
	].join("\r\n");
}

interface Server {
	port: number;
	raw: any;
	close(): Promise<void>;
	drop(): void;
}

async function serve(plugins: string[] = []): Promise<Server> {
	const server = hoodiecrow({
		plugins: [
			"ID",
			"IDLE",
			"UIDPLUS",
			"MOVE",
			"SPECIAL-USE",
			"ENABLE",
			"UNSELECT",
			...plugins,
		],
		storage: {
			INBOX: {
				messages: [
					{
						raw: raw("Older", "Mon, 28 Sep 2026 10:00:00 +0000"),
						flags: ["\\Seen"],
					},
					{raw: raw("Newer", "Tue, 29 Sep 2026 10:00:00 +0000"), flags: []},
				],
			},
			"": {
				folders: {
					Archive: {"special-use": "\\Archive"},
					Drafts: {"special-use": "\\Drafts"},
					Sent: {"special-use": "\\Sent"},
					Trash: {"special-use": "\\Trash"},
					Receipts: {},
				},
			},
		},
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const net = server.server ?? server;
	const sockets = new Set<{destroy(): void}>();
	net.on(
		"connection",
		(socket: {destroy(): void; on(e: string, f: () => void): void}) => {
			sockets.add(socket);
			socket.on("close", () => sockets.delete(socket));
		},
	);
	const port = net.address().port;
	return {
		port,
		raw: server,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
		drop: () => {
			for (const socket of sockets) {
				socket.destroy();
			}
		},
	};
}

function storeFor(port: number): IMAPStore {
	return new IMAPStore({
		host: "127.0.0.1",
		port,
		secure: false,
		user: "testuser",
		passwordCommand: "echo testpass",
	});
}

async function count(port: number, path: string): Promise<number> {
	const client = new ImapFlow({
		host: "127.0.0.1",
		port,
		secure: false,
		auth: {user: "testuser", pass: "testpass"},
		logger: false,
	});
	await client.connect();
	const status = await client.status(path, {messages: true});
	await client.logout();
	return status ? status.messages ?? 0 : 0;
}

test("folders come back with their roles, inbox first", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const folders = await store.folders();
		expect(folders.map((folder) => [folder.name, folder.role])).toEqual([
			["Inbox", "inbox"],
			["Drafts", "drafts"],
			["Sent", "sent"],
			["Archive", "archive"],
			["Trash", "trash"],
			["Receipts", undefined],
		]);
	} finally {
		await store.close();
		await server.close();
	}
});

test("a folder lists newest first, and a message can be read and flagged", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const [inbox] = await store.folders();
		const list = await store.list(inbox);
		expect(list.map((summary) => [summary.subject, summary.seen])).toEqual([
			["Newer", false],
			["Older", true],
		]);
		expect(list[0].from).toBe("Ada");
		const source = new TextDecoder().decode(await store.read(list[0].id));
		expect(source).toContain("Subject: Newer");
		await store.setSeen(list[0].id, true);
		await store.setSeen(list[1].id, false);
		const again = await store.list(inbox);
		expect(again.map((summary) => summary.seen)).toEqual([true, false]);
		expect(again.map((summary) => summary.starred)).toEqual([false, false]);
		await store.setStarred(list[1].id, true);
		const starred = await store.list(inbox);
		expect(starred.map((summary) => summary.starred)).toEqual([false, true]);
		expect(starred.map((summary) => summary.seen)).toEqual([true, false]);
		await store.setStarred(list[1].id, false);
		expect((await store.list(inbox)).map((summary) => summary.starred))
			.toEqual([false, false]);
	} finally {
		await store.close();
		await server.close();
	}
});

test("archiving and deleting move the message on the server, and back", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const [inbox] = await store.folders();
		const [newer, older] = await store.list(inbox);
		const archived = await store.move(newer.id, "archive");
		await store.move(older.id, "trash");
		expect(await store.list(inbox)).toEqual([]);
		expect(await count(server.port, "Archive")).toBe(1);
		expect(await count(server.port, "Trash")).toBe(1);
		expect(archived).not.toBe(null);
		await store.move(archived!, inbox);
		expect((await store.list(inbox)).map((summary) => summary.subject))
			.toEqual(["Newer"]);
		expect(await count(server.port, "Archive")).toBe(0);
	} finally {
		await store.close();
		await server.close();
	}
});

test("a list read while a move or a read mark is on its way already shows it", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const [inbox] = await store.folders();
		const [newer, older] = await store.list(inbox);
		let release = () => {};
		const held = new Promise<void>((resolve) => release = resolve);
		const use = store.pool.use.bind(store.pool);
		store.pool.use = (async (path: any, work: any, options: any) => {
			if (options && options.write) {
				await held;
			}

			return use(path, work, options);
		}) as typeof store.pool.use;
		const moving = store.move(older.id, "archive");
		const marking = store.setSeen(newer.id, true);
		expect(
			(await store.list(inbox)).map((summary) => [
				summary.subject,
				summary.seen,
			]),
		).toEqual([["Newer", true]]);
		expect(await count(server.port, "Archive")).toBe(0);
		release();
		await Promise.all([moving, marking]);
		expect(
			(await store.list(inbox)).map((summary) => [
				summary.subject,
				summary.seen,
			]),
		).toEqual([["Newer", true]]);
		expect(await count(server.port, "Archive")).toBe(1);
	} finally {
		await store.close();
		await server.close();
	}
});

test("drafts are saved to Drafts and can be discarded, and sent mail is filed", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const bytes = new TextEncoder().encode(
			raw("Draft", "Wed, 30 Sep 2026 10:00:00 +0000"),
		);
		const draft = await store.save("drafts", bytes);
		await store.save("sent", bytes);
		const [drafts] = (await store.folders()).filter((f) => f.role === "drafts");
		expect((await store.list(drafts)).map((summary) => summary.draft)).toEqual([
			true,
		]);
		expect(await count(server.port, "Drafts")).toBe(1);
		expect(await count(server.port, "Sent")).toBe(1);
		expect(draft).not.toBe(null);
		await store.discard(draft!);
		expect(await count(server.port, "Drafts")).toBe(0);
	} finally {
		await store.close();
		await server.close();
	}
});

test("saving a draft again with the same Message-ID keeps one copy", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const bytes = (body: string) =>
			new TextEncoder().encode(
				raw(body, "Wed, 30 Sep 2026 10:00:00 +0000").replace(
					/Message-ID: <[^>]*>/,
					"Message-ID: <d1@example.com>",
				),
			);
		await store.save("drafts", bytes("One"), "<d1@example.com>");
		await store.save("drafts", bytes("Two"), "<d1@example.com>");
		const kept = await store.save("drafts", bytes("Three"), "<d1@example.com>");
		expect(await count(server.port, "Drafts")).toBe(1);
		const fresh = storeFor(server.port);
		const [drafts] = (await fresh.folders()).filter((f) => f.role === "drafts");
		expect((await fresh.list(drafts)).map((summary) => summary.id)).toEqual([
			kept,
		]);
		await fresh.close();
	} finally {
		await store.close();
		await server.close();
	}
});

test("Gmail keeps its own copy of sent mail", () => {
	expect(savesSentItself(new Map([["X-GM-EXT-1", true]]))).toBe(true);
	expect(savesSentItself(new Map([["IDLE", true]]))).toBe(false);
});

test("new mail on the server is noticed", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const [inbox] = await store.folders();
		await store.list(inbox);
		let changes = 0;
		const stop = store.watch(inbox, () => changes++);
		const other = new ImapFlow({
			host: "127.0.0.1",
			port: server.port,
			secure: false,
			auth: {user: "testuser", pass: "testpass"},
			logger: false,
		});
		await other.connect();
		await other.append(
			"INBOX",
			raw("Brand new", "Wed, 30 Sep 2026 12:00:00 +0000"),
		);
		await other.logout();
		for (let i = 0; i < 300 && !changes; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(changes).toBeGreaterThan(0);
		stop();
		expect(
			(await store.list(inbox)).map((summary) => summary.subject),
		).toContain("Brand new");
	} finally {
		await store.close();
		await server.close();
	}
});

test("the app reads the IMAP inbox and archives with e", async () => {
	const server = await serve();
	const terminal = new FakeTerminal({cols: 80, rows: 20});
	const config: Config = {from: "you@example.com", smtp: null, imap: null};
	const session = await openApp(storeFor(server.port), config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const rows = () =>
		[...document.querySelectorAll(".row .subject")].map(
			(el: any) => el.textContent,
		);
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 200 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(!!check()).toBe(true);
	};
	try {
		await until(() => rows().length === 2);
		expect(rows()).toEqual(["Newer", "Older"]);
		await type(terminal, session.term, "e");
		await until(() => rows().length === 1);
		expect(rows()).toEqual(["Older"]);
		expect(await count(server.port, "Archive")).toBe(1);
	} finally {
		terminal.send("\x11");
		await session.closed;
		await server.close();
	}
});

test("closing while connecting leaves no connection open", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	const folders = store.folders();
	await store.close();
	await expect(folders).rejects.toThrow("closed");
	await expect(store.folders()).rejects.toThrow("closed");
	const closed = await Promise.race([
		server.close().then(() => true),
		new Promise((resolve) => setTimeout(() => resolve(false), 2000)),
	]);
	expect(closed).toBe(true);
});

test("a dropped connection reconnects and keeps watching for new mail", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const [inbox] = await store.folders();
		const [newest] = await store.list(inbox);
		let changes = 0;
		const stop = store.watch(inbox, () => changes++);
		await new Promise((resolve) => setTimeout(resolve, 200));
		server.drop();
		for (let i = 0; i < 100 && store.client; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(store.client).toBe(null);
		const source = new TextDecoder().decode(await store.read(newest.id));
		expect(source).toContain("Subject: Newer");
		await new Promise((resolve) => setTimeout(resolve, 200));
		const other = new ImapFlow({
			host: "127.0.0.1",
			port: server.port,
			secure: false,
			auth: {user: "testuser", pass: "testpass"},
			logger: false,
		});
		await other.connect();
		await other.append(
			"INBOX",
			raw("After the drop", "Wed, 30 Sep 2026 12:00:00 +0000"),
		);
		await other.logout();
		for (let i = 0; i < 300 && !changes; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(changes).toBeGreaterThan(0);
		stop();
	} finally {
		await store.close();
		await server.close();
	}
});

test("after a drop, a watched folder reconnects by itself and notices new mail", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const [inbox] = await store.folders();
		await store.list(inbox);
		let changes = 0;
		const stop = store.watch(inbox, () => changes++);
		await new Promise((resolve) => setTimeout(resolve, 200));
		server.drop();
		for (let i = 0; i < 300 && !store.client; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(store.client).not.toBe(null);
		changes = 0;
		await new Promise((resolve) => setTimeout(resolve, 300));
		const other = new ImapFlow({
			host: "127.0.0.1",
			port: server.port,
			secure: false,
			auth: {user: "testuser", pass: "testpass"},
			logger: false,
		});
		await other.connect();
		await other.append(
			"INBOX",
			raw("While away", "Wed, 30 Sep 2026 12:00:00 +0000"),
		);
		await other.logout();
		for (let i = 0; i < 300 && !changes; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(changes).toBeGreaterThan(0);
		stop();
	} finally {
		await store.close();
		await server.close();
	}
});

test("an email opens while a sync holds the main connection", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const [inbox] = await store.folders();
		const list = await store.list(inbox);
		const client = await store.connect();
		const lock = await client.getMailboxLock("Sent");
		try {
			const source = new TextDecoder().decode(await store.read(list[0].id));
			expect(source).toContain("Subject: Newer");
		} finally {
			lock.release();
		}
	} finally {
		await store.close();
		await server.close();
	}
});

test("a read that stalls gives up, and the next read gets a fresh connection", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	store.readTimeout = 200;
	try {
		const [inbox] = await store.folders();
		const [newest] = await store.list(inbox);
		const fetch = server.raw.getCommandHandler("UID FETCH");
		server.raw.setCommandHandler("UID FETCH", () => undefined);
		await expect(store.read(newest.id)).rejects.toThrow("stopped answering");
		server.raw.setCommandHandler("UID FETCH", fetch);
		const source = new TextDecoder().decode(await store.read(newest.id));
		expect(source).toContain("Subject: Newer");
	} finally {
		await store.close();
		await server.close();
	}
});

test("work runs side by side on up to three connections", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		const [inbox, ...rest] = await store.folders();
		await store.list(inbox);
		const noop = server.raw.getCommandHandler("NOOP");
		const held: Array<() => void> = [];
		server.raw.setCommandHandler("NOOP", (...args: unknown[]) => {
			held.push(() => noop(...args));
		});
		const lists = [inbox, ...rest, inbox, inbox].slice(0, 5)
			.map((folder) => store.fetchNewest(folder, 1));
		for (let i = 0; i < 100 && held.length < 3; i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(held.length).toBe(3);
		expect(store.pool.count).toBe(3);
		server.raw.setCommandHandler("NOOP", noop);
		for (const release of held.splice(0)) {
			release();
		}

		await Promise.all(lists);
		expect(store.pool.count).toBe(3);
	} finally {
		await store.close();
		await server.close();
	}
});

test("a connection quiet for a while is checked before it is used again", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	let opened = 0;
	const newClient = store.newClient.bind(store);
	store.newClient = () => {
		opened++;
		return newClient();
	};
	store.readTimeout = 200;
	try {
		const [inbox] = await store.folders();
		const [newest] = await store.list(inbox);
		expect(store.pool.count).toBe(1);
		for (const slot of store.pool.slots) {
			slot.used = 0;
		}

		const noop = server.raw.getCommandHandler("NOOP");
		server.raw.setCommandHandler("NOOP", () => undefined);
		const reading = store.read(newest.id);
		await new Promise((resolve) => setTimeout(resolve, 100));
		server.raw.setCommandHandler("NOOP", noop);
		const source = new TextDecoder().decode(await reading);
		expect(source).toContain("Subject: Newer");
		expect(opened).toBe(2);
	} finally {
		await store.close();
		await server.close();
	}
});

test("waking from sleep drops every connection and watches again", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	let opened = 0;
	const newClient = store.newClient.bind(store);
	store.newClient = () => {
		opened++;
		return newClient();
	};
	try {
		const [inbox] = await store.folders();
		await store.list(inbox);
		let changes = 0;
		const stop = store.watch(inbox, () => changes++);
		for (let i = 0; i < 100 && !store.client; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		const before = opened;
		store.checked = Date.now() - 60_000;
		store.tick();
		expect(store.pool.count).toBe(0);
		for (let i = 0; i < 300 && !changes; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(changes).toBeGreaterThan(0);
		expect(opened).toBeGreaterThan(before);
		expect(store.stale.has(inbox.path)).toBe(true);
		stop();
	} finally {
		await store.close();
		await server.close();
	}
});

test("Apple Notes hide everywhere except the Notes folder", async () => {
	const note = [
		"From: you@example.com",
		"Subject: Shopping list",
		"Date: Mon, 02 Feb 2015 10:00:00 +0000",
		"X-Uniform-Type-Identifier: com.apple.mail-note",
		"X-Universally-Unique-Identifier: 0F4E9C55-6C5C-4F2B-9E4A-1A2B3C4D5E6F",
		"Content-Type: text/html; charset=utf-8",
		"",
		"<div>Shopping list</div><div>Eggs</div>",
		"",
	].join("\r\n");
	const server = hoodiecrow({
		plugins: ["ID", "IDLE", "UIDPLUS", "MOVE", "SPECIAL-USE", "ENABLE"],
		storage: {
			INBOX: {messages: []},
			"": {
				folders: {
					Sent: {
						"special-use": "\\Sent",
						messages: [
							{raw: note, flags: ["\\Seen"]},
							{raw: raw("Real mail", "Tue, 29 Sep 2026 10:00:00 +0000")},
						],
					},
					Notes: {messages: [{raw: note, flags: ["\\Seen"]}]},
				},
			},
		},
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.server ?? server).address().port;
	const dir = await mkdtemp(join(tmpdir(), "riposte-notes-"));
	for (const cache of [null, join(dir, "cache.db")]) {
		const store = new IMAPStore(
			{
				host: "127.0.0.1",
				port,
				secure: false,
				user: "testuser",
				passwordCommand: "echo testpass",
			},
			{cache},
		);
		try {
			const folders = await store.folders();
			const sent = folders.find((folder) => folder.role === "sent")!;
			const notes = folders.find((folder) => folder.name === "Notes")!;
			expect((await store.list(sent)).map((s) => s.subject)).toEqual([
				"Real mail",
			]);
			expect((await store.list(notes)).map((s) => s.subject)).toEqual([
				"Shopping list",
			]);
		} finally {
			await store.close();
		}
	}

	await rm(dir, {recursive: true, force: true});
	await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("listing again soon does not sync again until new mail arrives", async () => {
	const server = await serve();
	const dir = await mkdtemp(join(tmpdir(), "riposte-sync-"));
	const store = new IMAPStore(
		{
			host: "127.0.0.1",
			port: server.port,
			secure: false,
			user: "testuser",
			passwordCommand: "echo testpass",
		},
		{cache: join(dir, "cache.db")},
	);
	let syncs = 0;
	const sync = store.syncNow.bind(store);
	store.syncNow = (...args) => {
		syncs++;
		return sync(...args);
	};
	try {
		const [inbox] = await store.folders();
		await store.list(inbox);
		await store.list(inbox);
		await store.list(inbox);
		expect(syncs).toBe(1);
		store.stale.add(inbox.path);
		await store.list(inbox);
		expect(syncs).toBe(2);
	} finally {
		await store.close();
		await server.close();
		await rm(dir, {recursive: true, force: true});
	}
});

test("the app opens the cached folders and inbox without the server", async () => {
	const server = await serve();
	const dir = await mkdtemp(join(tmpdir(), "riposte-offline-"));
	const account = {
		host: "127.0.0.1",
		port: server.port,
		secure: false,
		user: "testuser",
		passwordCommand: "echo testpass",
	};
	const first = new IMAPStore(account, {cache: join(dir, "cache.db")});
	const folders = await first.folders();
	await first.list(folders[0]);
	await first.close();
	await server.close();

	const store = new IMAPStore(account, {cache: join(dir, "cache.db")});
	expect(await store.cachedFolders()).toEqual(folders);
	const terminal = new FakeTerminal({cols: 80, rows: 20});
	const config: Config = {from: "you@example.com", smtp: null, imap: null};
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const rows = () =>
		[...document.querySelectorAll(".row .subject")].map(
			(el: any) => el.textContent,
		);
	try {
		for (let i = 0; i < 100 && rows().length < 2; i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(rows()).toEqual(["Newer", "Older"]);
	} finally {
		terminal.send("\x11");
		await session.closed;
		await rm(dir, {recursive: true, force: true});
	}
});

test("opening riposte shows mail that came while it was closed", async () => {
	const server = await serve();
	const dir = await mkdtemp(join(tmpdir(), "riposte-startup-"));
	const account = {
		host: "127.0.0.1",
		port: server.port,
		secure: false,
		user: "testuser",
		passwordCommand: "echo testpass",
	};
	const first = new IMAPStore(account, {cache: join(dir, "cache.db")});
	await first.list((await first.folders())[0]);
	await first.close();

	const other = new ImapFlow({
		host: "127.0.0.1",
		port: server.port,
		secure: false,
		auth: {user: "testuser", pass: "testpass"},
		logger: false,
	});
	await other.connect();
	await other.append(
		"INBOX",
		raw("While away", "Wed, 30 Sep 2026 12:00:00 +0000"),
	);
	await other.logout();

	const store = new IMAPStore(account, {cache: join(dir, "cache.db")});
	const terminal = new FakeTerminal({cols: 80, rows: 20});
	const config: Config = {from: "you@example.com", smtp: null, imap: null};
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const rows = () =>
		[...document.querySelectorAll(".row .subject")].map(
			(el: any) => el.textContent,
		);
	try {
		for (let i = 0; i < 200 && !rows().includes("While away"); i++) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		expect(rows()).toContain("While away");
	} finally {
		terminal.send("\x11");
		await session.closed;
		await server.close();
		await rm(dir, {recursive: true, force: true});
	}
});

test("contacts come from Sent recipients and Inbox senders", async () => {
	const server = await serve();
	const store = storeFor(server.port);
	try {
		await store.save(
			"sent",
			new TextEncoder().encode(
				[
					"From: You <you@example.com>",
					"To: Charles Babbage <babbage@example.com>",
					"Cc: mary@example.com",
					"Subject: Cards",
					"Date: Wed, 30 Sep 2026 10:00:00 +0000",
					"",
					"Hello.",
					"",
				].join("\r\n"),
			),
		);
		const sightings = await store.sightings();
		expect(
			sightings
				.map((sighting) => [
					sighting.address,
					sighting.name,
					sighting.sent,
					!!sighting.mine,
				])
				.sort(),
		).toEqual([
			["ada@example.com", "Ada", false, false],
			["ada@example.com", "Ada", false, false],
			["babbage@example.com", "Charles Babbage", true, false],
			["mary@example.com", "", true, false],
			["you@example.com", "You", true, true],
		]);
	} finally {
		await store.close();
		await server.close();
	}
});

test("mail moved away by another client leaves the list on the next sync", async () => {
	const server = await serve();
	const dir = await mkdtemp(join(tmpdir(), "riposte-sync-"));
	const store = new IMAPStore(
		{
			host: "127.0.0.1",
			port: server.port,
			secure: false,
			user: "testuser",
			passwordCommand: "echo testpass",
		},
		{cache: join(dir, "cache.db")},
	);
	try {
		const [inbox] = await store.folders();
		expect((await store.list(inbox)).map((each) => each.subject)).toEqual([
			"Newer",
			"Older",
		]);
		const stop = store.watch(inbox, () => undefined);
		const other = new ImapFlow({
			host: "127.0.0.1",
			port: server.port,
			secure: false,
			auth: {user: "testuser", pass: "testpass"},
			logger: false,
		});
		await other.connect();
		const lock = await other.getMailboxLock("INBOX");
		try {
			const [newer] = await other.search({subject: "Newer"}, {uid: true}) || [];
			await other.messageMove(String(newer), "Archive", {uid: true});
		} finally {
			lock.release();
		}

		await other.logout();
		await store.sync(inbox, 200);
		expect((await store.list(inbox)).map((each) => each.subject)).toEqual([
			"Older",
		]);
		stop();
	} finally {
		await store.close();
		await server.close();
		await rm(dir, {recursive: true, force: true});
	}
});

test("References are read from headers, even folded across lines", () => {
	const headers = Buffer.from(
		"X-Uniform-Type-Identifier: x\r\nReferences: <a@x>\r\n <b@x>\r\n\t<c@x>\r\n\r\n",
	);
	expect(parseReferences(headers)).toEqual(["<a@x>", "<b@x>", "<c@x>"]);
	expect(parseReferences(Buffer.from("\r\n"))).toEqual([]);
	expect(parseReferences(undefined)).toEqual([]);
});

test(
	"drafts save, list once, reopen and save again over IMAP with a cache",
	async () => {
		const server = await serve();
		const dir = await mkdtemp(join(tmpdir(), "riposte-drafts-"));
		const store = new IMAPStore(
			{
				host: "127.0.0.1",
				port: server.port,
				secure: false,
				user: "testuser",
				passwordCommand: "echo testpass",
			},
			{cache: join(dir, "cache.db")},
		);
		const terminal = new FakeTerminal({cols: 80, rows: 20});
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const press = (keys: string) => type(terminal, session.term, keys);
		const rows = () =>
			[...document.querySelectorAll(".row .subject")].map(
				(el: any) => el.textContent,
			);
		const notice = () => document.querySelector(".notice")?.textContent ?? "";
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 200 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		try {
			await until(() => rows().length === 2);
			await press("c");
			await until(() => document.querySelector(".compose"));
			await press("ada@example.com\t\tPlans\tFirst thoughts");
			await press("\x1b");
			await until(() => notice() === "Saved to Drafts.");
			expect(await count(server.port, "Drafts")).toBe(1);
			await press("gd");
			await until(() => rows().length === 1);
			expect(rows()).toEqual(["Draft Plans"]);
			await press("\r");
			await until(() => document.querySelector(".compose"));
			expect(document.querySelector(".text").textContent)
				.toContain("First thoughts");
			await press(" and more");
			await press("\x1b");
			await until(() => notice() === "Saved to Drafts.");
			expect(await count(server.port, "Drafts")).toBe(1);
			await until(() => rows().length === 1);
			await press("\r");
			await until(() => document.querySelector(".compose"));
			expect(document.querySelector(".text").textContent)
				.toContain("First thoughts and more");
			await press("\x1b");
			await until(() => !document.querySelector(".compose"));
			expect(rows()).toEqual(["Draft Plans"]);
			await press("gi");
			await until(() => rows().length === 2);
			await press("r");
			await until(() => document.querySelector(".compose"));
			await press("Yes");
			await press("\x1b");
			await until(() => notice() === "Saved to Drafts.");
			await press("r");
			await until(() => document.querySelector(".compose"));
			expect(document.querySelector(".text").textContent).toContain("Yes");
			await press("\x1b");
			await until(() => !document.querySelector(".compose"));
			expect(await count(server.port, "Drafts")).toBe(2);
		} finally {
			terminal.send("\x11");
			await session.closed;
			await rm(dir, {recursive: true, force: true});
			await server.close();
		}
	},
	60_000,
);

test(
	"R picks up a reply draft made in another client",
	async () => {
		const server = await serve();
		const dir = await mkdtemp(join(tmpdir(), "riposte-reload-"));
		const store = new IMAPStore(
			{
				host: "127.0.0.1",
				port: server.port,
				secure: false,
				user: "testuser",
				passwordCommand: "echo testpass",
			},
			{cache: join(dir, "cache.db")},
		);
		const terminal = new FakeTerminal({cols: 80, rows: 20});
		const config: Config = {from: "you@example.com", smtp: null, imap: null};
		const session = await openApp(store, config, {
			transport: terminal.transport,
			cellSize: CELL,
		});
		const document = session.term.document as any;
		const marker = () => document.querySelector(".row .from .draft");
		const until = async (check: () => unknown) => {
			for (let i = 0; i < 200 && !check(); i++) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}

			expect(!!check()).toBe(true);
		};
		try {
			await until(() => document.querySelectorAll(".row").length === 2);
			await new Promise((resolve) => setTimeout(resolve, 200));
			expect(marker()).toBe(null);
			const other = new ImapFlow({
				host: "127.0.0.1",
				port: server.port,
				secure: false,
				auth: {user: "testuser", pass: "testpass"},
				logger: false,
			});
			await other.connect();
			await other.append(
				"Drafts",
				[
					"From: you@example.com",
					"To: ada@example.com",
					"Subject: Re: Newer",
					"In-Reply-To: <Newer@example.com>",
					"Message-ID: <elsewhere@example.com>",
					"",
					"Started on my phone.",
					"",
				].join("\r\n"),
				["\\Draft"],
			);
			await other.logout();
			await type(terminal, session.term, "\x12");
			await until(marker);
		} finally {
			terminal.send("\x11");
			await session.closed;
			await rm(dir, {recursive: true, force: true});
			await server.close();
		}
	},
	30_000,
);

test("a read on a connection that dropped in the pool goes again on a fresh one, and a write doesn't", async () => {
	const opened: Array<{usable: boolean}> = [];
	const pool = new Pool({
		open: async () => {
			const client = {
				usable: true,
				mailbox: false,
				on: () => undefined,
				logout: async () => undefined,
			};
			opened.push(client);
			return client as unknown as ImapFlow;
		},
	});
	const gone = (client: {usable: boolean}) => {
		client.usable = false;
		throw Object.assign(new Error("Connection not available"), {
			code: "NoConnection",
		});
	};
	const read = await pool.use(
		null,
		async (client) => {
			const each = client as unknown as {usable: boolean};
			if (each === opened[0]) {
				gone(each);
			}

			return opened.indexOf(each);
		},
		{select: false},
	);
	expect(read).toBe(1);

	const write = pool.use(
		"INBOX",
		async (client) => {
			gone(client as unknown as {usable: boolean});
		},
		{select: false, write: true},
	);
	await expect(write).rejects.toThrow("Connection not available");
	expect(opened.length).toBe(2);
	await pool.close();
});
