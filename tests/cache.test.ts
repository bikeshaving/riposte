import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import hoodiecrow from "hoodiecrow-imap";
import {ImapFlow} from "imapflow";

import {IMAPStore} from "../src/imap.ts";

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
			passwordCommand: "printf testpass",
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
			expect(offline.counts.reads).toBe(0);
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
