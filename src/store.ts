import {chmod, mkdir} from "node:fs/promises";
import {dirname, join} from "node:path";

import {Database, type Driver, type Row, table, z} from "@b9g/zen";

import {directory, openSQLite} from "./config.ts";
import type {Draft} from "./sending.ts";

export type Role =
	"inbox" | "flagged" | "sent" | "drafts" | "archive" | "trash" | "junk";

export interface Folder {
	name: string;
	path: string;
	role?: Role;
}

export interface Summary {
	id: string;
	from: string;
	subject: string;
	date: Date | null;
	seen: boolean;
	starred?: boolean;
	note?: boolean;
	draft?: boolean;
	messageId?: string;
	inReplyTo?: string;
	references?: string[];
	threadId?: string;
	replyDraft?: boolean;
}

export interface SearchResult {
	folder: Folder;
	results: Summary[];
}

export interface Sighting {
	name: string;
	address: string;
	date: Date | null;
	sent: boolean;
	bulk?: boolean;
	mine?: boolean;
}

export interface Store {
	readonly name: string;
	readonly counts?: Record<string, number>;
	folders(): Promise<Folder[]>;
	cachedFolders?(): Promise<Folder[]>;
	list(folder: Folder, options?: {limit?: number}): Promise<Summary[]>;
	read(id: string): Promise<Uint8Array>;
	setSeen(id: string, seen: boolean): Promise<string>;
	setStarred?(id: string, starred: boolean): Promise<string>;
	move(id: string, to: Role | Folder): Promise<string | null>;
	save(
		role: "sent" | "drafts",
		raw: Uint8Array,
		messageId?: string,
		always?: boolean,
	): Promise<string | null>;
	discard(id: string): Promise<void>;
	discardDraft?(messageId: string): Promise<void>;
	unread?(folder: Folder): Promise<number>;
	sync?(folder: Folder, limit: number): Promise<boolean>;
	relatives?(summaries: Summary[]): Promise<Summary[]>;
	search?(query: string, folder: Folder): Promise<SearchResult>;
	watch?(folder: Folder, onchange: () => unknown): () => void;
	listen?(folder: Folder, onchange: () => unknown): () => void;
	sightings?(): Promise<Sighting[]>;
	close(): Promise<void>;
}

export const ROLE_ORDER: Role[] = [
	"inbox",
	"flagged",
	"drafts",
	"sent",
	"archive",
	"junk",
	"trash",
];

export function sortFolders(folders: Folder[]): Folder[] {
	const rank = (folder: Folder) =>
		folder.role ? ROLE_ORDER.indexOf(folder.role) : ROLE_ORDER.length;
	return [...folders].sort(
		(a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
	);
}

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

function summaryFromRow(row: Row<typeof Messages>): Summary {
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
	return join(
		directory("cache", env),
		`${account.replace(/[^\w.@-]/g, "_")}.db`,
	);
}

export class Cache {
	db: Database;
	driver: Driver;

	constructor(db: Database, driver: Driver) {
		this.db = db;
		this.driver = driver;
	}

	static async open(path: string): Promise<Cache> {
		await mkdir(dirname(path), {recursive: true, mode: 0o700});
		const driver = await openSQLite(path);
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
		return rows.map(summaryFromRow);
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
						...summaryFromRow(row),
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

export interface Thread {
	messages: Summary[];
	here: Summary[];
	latest: Summary;
	unread: boolean;
}

export function messageKey(id = ""): string {
	return id.trim().replace(/^<|>$/g, "").toLowerCase();
}

export function buildThreads(here: Summary[], related: Summary[]): Thread[] {
	const parent = new Map<string, string>();
	const root = (node: string): string => {
		let at = node;
		while (parent.has(at) && parent.get(at) !== at) {
			at = parent.get(at)!;
		}

		parent.set(node, at);
		return at;
	};
	const join = (a: string, b: string) => {
		const ra = root(a);
		const rb = root(b);
		if (ra !== rb) {
			parent.set(rb, ra);
		}
	};

	const seen = new Set<string>();
	const all: Array<{summary: Summary; node: string; here: boolean}> = [];
	for (const [list, isHere] of [[here, true], [related, false]] as const) {
		for (const summary of list) {
			const key = messageKey(summary.messageId);
			if (key && seen.has(key)) {
				continue;
			}

			if (key) {
				seen.add(key);
			}

			const node = key ? `id:${key}` : `row:${all.length}`;
			root(node);
			for (const linked of [summary.inReplyTo, ...summary.references ?? []]) {
				const other = messageKey(linked);
				if (other) {
					join(node, `id:${other}`);
				}
			}

			if (summary.threadId) {
				join(node, `thread:${summary.threadId}`);
			}

			all.push({summary, node, here: isHere});
		}
	}

	const groups = new Map<string, typeof all>();
	for (const entry of all) {
		const key = root(entry.node);
		const group = groups.get(key);
		if (group) {
			group.push(entry);
		} else {
			groups.set(key, [entry]);
		}
	}

	const time = (summary: Summary) => summary.date?.getTime() ?? 0;
	const threads: Thread[] = [];
	for (const group of groups.values()) {
		const inFolder = group.filter((entry) => entry.here)
			.map((entry) => entry.summary)
			.sort((a, b) => time(b) - time(a));
		if (!inFolder.length) {
			continue;
		}

		const messages = group.map((entry) => entry.summary)
			.sort((a, b) => time(a) - time(b));
		threads.push({
			messages,
			here: inFolder,
			latest: messages[messages.length - 1],
			unread: inFolder.some((summary) => !summary.seen),
		});
	}

	return threads.sort((a, b) =>
		time(b.latest) - time(a.latest) || time(b.here[0]) - time(a.here[0]));
}

export interface DraftEntry {
	key: string;
	draft: Draft | null;
	summary: Summary | null;
	pending: boolean;
}

export interface DraftBook {
	readonly entries: DraftEntry[];
	sync(summaries: Summary[]): void;
	keep(draft: Draft): DraftEntry;
	settle(draft: Draft): void;
	revert(draft: Draft): void;
	forget(messageId: string): DraftEntry | null;
	find(messageId: string): DraftEntry | null;
	forConversation(messageIds: string[]): DraftEntry | null;
	answers(messageId: string): boolean;
	load(
		entry: DraftEntry,
		read: (summary: Summary) => Promise<Draft>,
	): Promise<Draft>;
}

function repliesTo(entry: DraftEntry): string[] {
	const {draft, summary} = entry;
	const inReplyTo = draft
		? draft.inReplyTo
		: summary ? summary.inReplyTo ?? "" : "";
	const references = draft
		? draft.references.split(/\s+/)
		: summary ? summary.references ?? [] : [];
	return [inReplyTo, ...references].map((id) => messageKey(id)).filter(Boolean);
}

function savedTime(entry: DraftEntry): number {
	const {draft, summary} = entry;
	const date = draft && draft.savedAt
		? draft.savedAt
		: summary ? summary.date : null;
	return date ? date.getTime() : Date.now();
}

export function createDraftBook(): DraftBook {
	let entries: DraftEntry[] = [];
	const loading = new Map<DraftEntry, Promise<Draft>>();

	const find = (messageId: string) => {
		const key = messageKey(messageId);
		return key ? entries.find((entry) => entry.key === key) ?? null : null;
	};

	return {
		get entries() {
			return entries;
		},
		sync(summaries) {
			const newest = new Map<string, Summary>();
			for (const summary of summaries) {
				const key = messageKey(summary.messageId) || summary.id;
				const seen = newest.get(key);
				if (
					!seen || (summary.date?.getTime() ?? 0) > (seen.date?.getTime() ?? 0)
				) {
					newest.set(key, summary);
				}
			}

			const next: DraftEntry[] = [];
			for (const [key, summary] of newest) {
				const entry = entries.find((each) => each.key === key);
				if (entry) {
					if (
						entry.summary && entry.summary.id !== summary.id && !entry.pending
					) {
						entry.draft = null;
						loading.delete(entry);
					}

					entry.summary = summary;
					next.push(entry);
				} else {
					next.push({key, draft: null, summary, pending: false});
				}
			}

			for (const entry of entries) {
				if (entry.pending && !newest.has(entry.key)) {
					next.push(entry);
				}
			}

			entries = next;
		},
		keep(draft) {
			const key = messageKey(draft.messageId);
			let entry = find(draft.messageId);
			if (entry) {
				entry.draft = draft;
				entry.pending = true;
			} else {
				entry = {key, draft, summary: null, pending: true};
				entries = [...entries, entry];
			}

			return entry;
		},
		settle(draft) {
			const entry = find(draft.messageId);
			if (entry && entry.draft === draft) {
				entry.pending = false;
			}
		},
		revert(draft) {
			const entry = find(draft.messageId);
			if (!entry || entry.draft !== draft) {
				return;
			}

			if (entry.summary) {
				entry.draft = null;
				entry.pending = false;
			} else {
				entries = entries.filter((each) => each !== entry);
			}
		},
		forget(messageId) {
			const entry = find(messageId);
			if (entry) {
				entries = entries.filter((each) => each !== entry);
				loading.delete(entry);
			}

			return entry;
		},
		find,
		forConversation(messageIds) {
			const keys = new Set(
				messageIds.map((id) => messageKey(id)).filter(Boolean),
			);
			return entries
				.filter((entry) => repliesTo(entry).some((key) => keys.has(key)))
				.sort((a, b) => savedTime(b) - savedTime(a))[0] ?? null;
		},
		answers(messageId) {
			const key = messageKey(messageId);
			return !!key && entries.some((entry) => repliesTo(entry)[0] === key);
		},
		load(entry, read) {
			if (entry.draft) {
				return Promise.resolve(entry.draft);
			}

			let pending = loading.get(entry);
			if (!pending) {
				pending = read(entry.summary!).then((draft) => {
					if (!entry.draft) {
						entry.draft = draft;
					}

					return entry.draft;
				});
				pending.catch(() => loading.delete(entry));
				loading.set(entry, pending);
			}

			return pending;
		},
	};
}
