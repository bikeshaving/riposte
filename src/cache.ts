import {chmod, mkdir} from "node:fs/promises";
import {homedir} from "node:os";
import {dirname, join} from "node:path";

import {Database, type Row, table, z} from "@b9g/zen";
import BunDriver from "@b9g/zen/bun";

import type {Folder, Role, Summary} from "./store.ts";

const VERSION = 9;
const SOURCES = 200;
const LARGEST = 5_000_000;

const Mailboxes = table("mailboxes", {
	path: z.string().db.primary(),
	validity: z.string(),
	next: z.number().int(),
	complete: z.boolean(),
});

const Folders = table("folders", {
	path: z.string().db.primary(),
	name: z.string(),
	role: z.string().nullable(),
	position: z.number().int(),
});

const Messages = table(
	"messages",
	{
		id: z.string().db.primary(),
		folder: z.string(),
		uid: z.number().int(),
		date: z.date().nullable(),
		from: z.string(),
		subject: z.string(),
		seen: z.boolean(),
		starred: z.boolean(),
		note: z.boolean(),
		draft: z.boolean(),
		messageId: z.string(),
		inReplyTo: z.string(),
		references: z.string(),
		threadId: z.string(),
	},
	{indexes: [["folder", "date"], ["folder", "uid"]]},
);

const Sources = table("sources", {
	id: z.string().db.primary(),
	folder: z.string(),
	opened: z.number().db.index(),
	source: z.string(),
});

export interface MailboxState {
	path: string;
	validity: string;
	next: number;
	complete: boolean;
}

export interface Flags {
	seen: boolean;
	starred: boolean;
}

export interface CachedMessage extends Summary {
	folder: string;
	uid: number;
}

function summaryOf(row: Row<typeof Messages>): Summary {
	return {
		id: row.id,
		from: row.from,
		subject: row.subject,
		date: row.date,
		seen: row.seen,
		starred: row.starred,
		note: row.note,
		draft: row.draft,
		messageId: row.messageId,
		inReplyTo: row.inReplyTo,
		references: row.references ? row.references.split(" ") : [],
		threadId: row.threadId,
	};
}

export function cachePath(
	account: string,
	env: Record<string, string | undefined>,
): string {
	const base = env.XDG_CACHE_HOME || join(homedir(), ".cache");
	return join(base, "riposte", `${account.replace(/[^\w.@-]/g, "_")}.db`);
}

export class Cache {
	db: Database;
	driver: BunDriver;

	constructor(db: Database, driver: BunDriver) {
		this.db = db;
		this.driver = driver;
	}

	static async open(path: string): Promise<Cache> {
		await mkdir(dirname(path), {recursive: true, mode: 0o700});
		const driver = new BunDriver(`sqlite://${path}`);
		const db = new Database(driver);
		db.addEventListener("upgradeneeded", (ev) => {
			const upgrade = ev as Event &
				{oldVersion: number; waitUntil(promise: Promise<unknown>): void};
			upgrade.waitUntil(
				(async () => {
					if (upgrade.oldVersion < 9) {
						await db.exec`DROP TABLE IF EXISTS ${Messages}`;
						await db.exec`DROP TABLE IF EXISTS ${Mailboxes}`;
						await db.ensureTable(Mailboxes);
						await db.ensureTable(Messages);
					}

					await db.ensureTable(Folders);
					await db.ensureTable(Sources);
				})(),
			);
		});
		await db.open(VERSION);
		await chmod(path, 0o600);
		return new Cache(db, driver);
	}

	async folders(): Promise<Folder[]> {
		const rows = await this.db.all(Folders)`ORDER BY position`;
		return rows.map((row) => ({
			name: row.name,
			path: row.path,
			...(row.role ? {role: row.role as Role} : {}),
		}));
	}

	async setFolders(folders: Folder[]): Promise<void> {
		await this.db.exec`DELETE FROM ${Folders}`;
		if (folders.length) {
			await this.db.exec`
				INSERT INTO ${Folders} ${Folders.values(folders.map((folder, i) => ({path: folder.path, name: folder.name, role: folder.role ?? null, position: i})))}
			`;
		}
	}

	async mailbox(path: string): Promise<MailboxState | null> {
		return await this.db.get(Mailboxes, path) ?? null;
	}

	async setMailbox(state: MailboxState): Promise<void> {
		await this.db.exec`
			INSERT INTO ${Mailboxes} ${Mailboxes.values([state])}
			ON CONFLICT(path) DO UPDATE SET
				validity = excluded.validity,
				next = excluded.next,
				complete = excluded.complete
		`;
	}

	async clear(path: string): Promise<void> {
		await this.db.exec`DELETE FROM ${Messages} WHERE folder = ${path}`;
		await this.db.exec`DELETE FROM ${Sources} WHERE folder = ${path}`;
		await this.db.exec`DELETE FROM ${Mailboxes} WHERE path = ${path}`;
	}

	async put(messages: CachedMessage[]): Promise<void> {
		for (let i = 0; i < messages.length; i += 200) {
			const rows = messages
				.slice(i, i + 200)
				.map((message) => ({
					id: message.id,
					folder: message.folder,
					uid: message.uid,
					date: message.date,
					from: message.from,
					subject: message.subject,
					seen: message.seen,
					starred: !!message.starred,
					note: !!message.note,
					draft: !!message.draft,
					messageId: message.messageId ?? "",
					inReplyTo: message.inReplyTo ?? "",
					references: (message.references ?? []).join(" "),
					threadId: message.threadId ?? "",
				}));
			await this.db.exec`
				INSERT INTO ${Messages} ${Messages.values(rows)}
				ON CONFLICT(id) DO UPDATE SET
					date = excluded.date,
					"from" = excluded."from",
					subject = excluded.subject,
					seen = excluded.seen,
					starred = excluded.starred,
					draft = excluded.draft
			`;
		}
	}

	async list(path: string, limit: number): Promise<Summary[]> {
		const rows = await this.db.all(Messages)`
			WHERE folder = ${path}
			ORDER BY date DESC, uid DESC
			LIMIT ${limit}
		`;
		return rows.map(summaryOf);
	}

	async relatives(
		threadIds: string[],
		messageIds: string[],
	): Promise<CachedMessage[]> {
		const found: CachedMessage[] = [];
		for (const [column, values] of [
			["threadId", threadIds],
			["messageId", messageIds],
		] as const) {
			const wanted = [...new Set(values.filter(Boolean))];
			for (let i = 0; i < wanted.length; i += 200) {
				const rows = await this.db.all(Messages)`
					WHERE ${Messages.in(column, wanted.slice(i, i + 200))}
				`;
				found.push(
					...rows.map((row) => ({
						...summaryOf(row),
						folder: row.folder,
						uid: row.uid,
					})),
				);
			}
		}

		return found;
	}

	async count(path: string): Promise<number> {
		return Number(
			await this.db.val<number>`
				SELECT COUNT(*) FROM ${Messages} WHERE folder = ${path}
			`,
		);
	}

	async flags(path: string): Promise<Map<number, Flags>> {
		const rows = await this.db.query<{
			uid: number;
			seen: number | boolean;
			starred: number | boolean;
		}>`
			SELECT uid, seen, starred FROM ${Messages} WHERE folder = ${path}
		`;
		return new Map(
			rows.map((row) => [
				Number(row.uid),
				{seen: !!row.seen, starred: !!row.starred},
			]),
		);
	}

	async setSeen(id: string, seen: boolean): Promise<void> {
		await this.db.exec`UPDATE ${Messages} SET seen = ${seen} WHERE id = ${id}`;
	}

	async setStarred(id: string, starred: boolean): Promise<void> {
		await this.db.exec`
			UPDATE ${Messages} SET starred = ${starred} WHERE id = ${id}
		`;
	}

	async copies(path: string, messageId: string): Promise<string[]> {
		const rows = await this.db.query<{id: string}>`
			SELECT id FROM ${Messages}
			WHERE folder = ${path} AND messageId = ${messageId}
		`;
		return rows.map((row) => row.id);
	}

	async remove(ids: string[]): Promise<void> {
		for (let i = 0; i < ids.length; i += 200) {
			await this.db.exec`
				DELETE FROM ${Messages} WHERE ${Messages.in("id", ids.slice(i, i + 200))}
			`;
			await this.db.exec`
				DELETE FROM ${Sources} WHERE ${Sources.in("id", ids.slice(i, i + 200))}
			`;
		}
	}

	async source(id: string): Promise<Uint8Array | null> {
		const row = await this.db.get(Sources, id);
		if (!row) {
			return null;
		}

		await this.db.exec`
			UPDATE ${Sources} SET opened = ${Date.now()} WHERE id = ${id}
		`;
		return new Uint8Array(Buffer.from(row.source, "base64"));
	}

	async keepSource(
		id: string,
		folder: string,
		source: Uint8Array,
	): Promise<void> {
		if (source.length > LARGEST) {
			return;
		}

		const row = {
			id,
			folder,
			opened: Date.now(),
			source: Buffer.from(source).toString("base64"),
		};
		await this.db.exec`
			INSERT INTO ${Sources} ${Sources.values([row])}
			ON CONFLICT(id) DO UPDATE SET
				opened = excluded.opened,
				source = excluded.source
		`;
		await this.db.exec`
			DELETE FROM ${Sources} WHERE id NOT IN (
				SELECT id FROM ${Sources} ORDER BY opened DESC LIMIT ${SOURCES}
			)
		`;
	}

	async close(): Promise<void> {
		await this.driver.close();
	}
}
