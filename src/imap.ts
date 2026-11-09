import {ImapFlow, type ListResponse} from "imapflow";

import {Cache, type CachedMessage} from "./cache.ts";
import {isBulk} from "./contacts.ts";
import {password} from "./smtp.ts";
import {
	type Folder,
	type Role,
	type SearchResult,
	type Sighting,
	sortFolders,
	type Store,
	type Summary,
} from "./store.ts";

export interface IMAPConfig {
	host: string;
	port?: number;
	secure?: boolean;
	user: string;
	password?: string;
	passwordCommand?: string;
}

const SPECIAL_USE: Record<string, Role> = {
	"\\Inbox": "inbox",
	"\\Sent": "sent",
	"\\Drafts": "drafts",
	"\\Archive": "archive",
	"\\Flagged": "flagged",
	"\\All": "archive",
	"\\Trash": "trash",
	"\\Junk": "junk",
};

const PAGE = 200;
const SIGHTINGS = 500;
const BULK_HEADERS = [
	"list-id",
	"list-unsubscribe",
	"precedence",
	"auto-submitted",
];
const SYNC_INTERVAL = 60_000;

const RETRY_DELAYS = [1000, 2000, 5000, 15000, 30000, 60000];

export class IMAPStore implements Store {
	config: IMAPConfig;
	client: ImapFlow | null;
	connecting: Promise<ImapFlow> | null;
	reader: Promise<ImapFlow> | null;
	secret: Promise<string> | null;
	known: Folder[];
	cachePath: string | null;
	opening: Promise<Cache | null> | null;
	listeners: Set<{path: string; onchange(): unknown}>;
	readTimeout: number;
	closed: boolean;
	retry: ReturnType<typeof setTimeout> | undefined;
	retries: number;
	synced: Map<string, number>;
	syncing: Map<string, Promise<boolean>>;
	stale: Set<string>;
	counts: {connections: number; drops: number; syncs: number; reads: number};

	constructor(
		config: IMAPConfig,
		{cache = null}: {cache?: string | null} = {},
	) {
		this.config = config;
		this.client = null;
		this.connecting = null;
		this.reader = null;
		this.secret = null;
		this.known = [];
		this.cachePath = cache;
		this.opening = null;
		this.listeners = new Set();
		this.synced = new Map();
		this.syncing = new Map();
		this.stale = new Set();
		this.counts = {connections: 0, drops: 0, syncs: 0, reads: 0};
		this.readTimeout = 15_000;
		this.closed = false;
		this.retry = undefined;
		this.retries = 0;
	}

	get name(): string {
		return `${this.config.user} on ${this.config.host}`;
	}

	connect(): Promise<ImapFlow> {
		if (this.closed) {
			return Promise.reject(new Error("The mail connection is closed."));
		}

		if (this.client && !this.client.usable) {
			this.forget(this.client);
		}

		this.connecting ??= (async () => {
			const client = await this.newClient();
			client.on("close", () => {
				this.counts.drops++;
				this.forget(client);
			});
			client.on("exists", (event: {path: string}) => {
				this.stale.add(event.path);
				for (const listener of this.listeners) {
					if (listener.path === event.path) {
						listener.onchange();
					}
				}
			});
			await client.connect();
			this.counts.connections++;
			if (this.closed) {
				await client.logout().catch(() => client.close());
				throw new Error("The mail connection is closed.");
			}

			this.client = client;
			const watched = [...this.listeners].at(-1);
			if (watched) {
				void client.getMailboxLock(watched.path)
					.then((lock) => lock.release(), () => undefined);
			}

			return client;
		})();
		const connecting = this.connecting;
		connecting.catch(() => {
			if (this.connecting === connecting) {
				this.connecting = null;
			}
		});
		return connecting;
	}

	async newClient(): Promise<ImapFlow> {
		const {host, port, secure = true, user, password: given, passwordCommand} =
			this.config;
		if (passwordCommand && !this.secret) {
			const secret = password(passwordCommand);
			secret.catch(() => {
				if (this.secret === secret) {
					this.secret = null;
				}
			});
			this.secret = secret;
		}

		const client = new ImapFlow({
			host,
			port: port ?? (secure ? 993 : 143),
			secure,
			auth: {user, pass: given ?? (this.secret ? await this.secret : "")},
			logger: false,
			autoIdleDelay: 2000,
		});
		client.on("error", () => undefined);
		return client;
	}

	connectReader(): Promise<ImapFlow> {
		if (this.closed) {
			return Promise.reject(new Error("The mail connection is closed."));
		}

		this.reader ??= (async () => {
			const client = await this.newClient();
			const reader = this.reader;
			client.on("close", () => {
				if (this.reader === reader) {
					this.reader = null;
				}
			});
			await client.connect();
			if (this.closed) {
				await client.logout().catch(() => client.close());
				throw new Error("The mail connection is closed.");
			}

			return client;
		})();
		const reader = this.reader;
		reader.then((client) => {
			if (!client.usable && this.reader === reader) {
				this.reader = null;
			}
		}, () => {
			if (this.reader === reader) {
				this.reader = null;
			}
		});
		return reader;
	}

	async dropReader(): Promise<void> {
		const reader = this.reader;
		this.reader = null;
		const client = await reader?.catch(() => null);
		client?.close();
	}

	forget(client: ImapFlow): void {
		if (this.client === client) {
			this.client = null;
			this.connecting = null;
			this.reconnectLater();
		}
	}

	reconnectLater(): void {
		if (this.closed || this.retry || !this.listeners.size) {
			return;
		}

		const delay = RETRY_DELAYS[Math.min(this.retries, RETRY_DELAYS.length - 1)];
		this.retries++;
		this.retry = setTimeout(() => {
			this.retry = undefined;
			void this.connect().then(() => {
				this.retries = 0;
				for (const listener of this.listeners) {
					listener.onchange();
				}
			}, () => this.reconnectLater());
		}, delay);
	}

	async folders(): Promise<Folder[]> {
		const client = await this.connect();
		this.connectReader().catch(() => undefined);
		const list = await client.list();
		this.known = sortFolders(
			list
				.filter((box) => !box.flags.has("\\Noselect"))
				.map((box) => toFolder(box)),
		);
		const cache = await this.cache();
		await cache?.setFolders(this.known).catch(() => undefined);
		return this.known;
	}

	async cachedFolders(): Promise<Folder[]> {
		const cache = await this.cache();
		const folders = cache ? await cache.folders() : [];
		if (folders.length && !this.known.length) {
			this.known = folders;
		}

		return folders;
	}

	async list(
		folder: Folder,
		{limit = PAGE}: {limit?: number} = {},
	): Promise<Summary[]> {
		const cache = await this.cache();
		if (!cache) {
			return hideNotes(folder, await this.fetchNewest(folder, limit));
		}

		const cached = await cache.list(folder.path, limit);
		const state = await cache.mailbox(folder.path);
		if (state && (cached.length >= limit || state.complete)) {
			const last = this.synced.get(folder.path) ?? 0;
			if (
				!this.syncing.has(folder.path) &&
				(this.stale.has(folder.path) || Date.now() - last > SYNC_INTERVAL)
			) {
				void this.sync(folder, limit).then((changed) => {
					if (changed) {
						this.notify(folder);
					}
				}, () => undefined);
			}

			return hideNotes(folder, cached);
		}

		await this.sync(folder, limit);
		return hideNotes(folder, await cache.list(folder.path, limit));
	}

	async relatives(summaries: Summary[]): Promise<Summary[]> {
		const cache = await this.cache();
		if (!cache) {
			return [];
		}

		const folders = this.known.length ? this.known : await this.folders();
		const skipped = new Set(
			folders
				.filter(
					(each) =>
						each.role === "junk" ||
					each.role === "trash" ||
					each.role === "drafts",
				)
				.map((each) => each.path),
		);
		const present = new Set(summaries.map((summary) => summary.id));
		const found = await cache.relatives(
			summaries.map((summary) => summary.threadId ?? ""),
			summaries.flatMap((summary) =>
				[summary.inReplyTo ?? "", ...summary.references ?? []]),
		);
		return found.filter(
			(message) =>
				!present.has(message.id) &&
				!skipped.has(message.folder) &&
				!message.note,
		);
	}

	sync(folder: Folder, limit: number): Promise<boolean> {
		const running = this.syncing.get(folder.path);
		if (running) {
			return running;
		}

		this.counts.syncs++;
		this.stale.delete(folder.path);
		const sync = (async () => {
			try {
				return await this.syncNow(folder, limit);
			} finally {
				this.syncing.delete(folder.path);
				this.synced.set(folder.path, Date.now());
				await this.reselect(folder).catch(() => undefined);
			}
		})();
		this.syncing.set(folder.path, sync);
		return sync;
	}

	async syncNow(folder: Folder, limit: number): Promise<boolean> {
		const cache = await this.cache();
		if (!cache) {
			return false;
		}

		const client = await this.answering(this.connect());
		const lock = await this.answering(
			client.getMailboxLock(folder.path),
			(late) => late.release(),
		);
		try {
			await this.answering(client.noop());
			const box = client.mailbox;
			if (!box) {
				return false;
			}

			let next = box.uidNext;
			const validity = String(box.uidValidity);
			let state = await cache.mailbox(folder.path);
			let changed = false;
			if (state && state.validity !== validity) {
				await cache.clear(folder.path);
				state = null;
				changed = true;
			}

			if (state) {
				const fresh = (await this.fetchSummaries(
					client,
					folder,
					`${state.next}:*`,
					true,
				)).filter((message) => message.uid >= state!.next);
				if (fresh.length) {
					await cache.put(fresh);
					next = Math.max(next, ...fresh.map((message) => message.uid + 1));
					changed = true;
				}

				const known = await cache.flags(folder.path);
				if (known.size) {
					const oldest = Math.min(...known.keys());
					const current = new Map<number, boolean>();
					for await (const message of client.fetch(
						`${oldest}:*`,
						{uid: true, flags: true},
						{uid: true},
					)) {
						current.set(
							message.uid,
							message.flags ? message.flags.has("\\Seen") : false,
						);
					}

					const gone = [...known.keys()].filter((uid) => !current.has(uid));
					if (gone.length) {
						await cache.remove(gone.map((uid) => encodeId(folder.path, uid)));
						changed = true;
					}

					for (const [uid, seen] of current) {
						if (known.has(uid) && known.get(uid) !== seen) {
							await cache.setSeen(encodeId(folder.path, uid), seen);
							changed = true;
						}
					}
				}
			}

			const have = await cache.count(folder.path);
			if (have < limit && have < box.exists) {
				const top = box.exists - have;
				const bottom = Math.max(1, box.exists - limit + 1);
				if (top >= bottom) {
					await cache.put(
						await this.fetchSummaries(
							client,
							folder,
							`${bottom}:${top}`,
							false,
						),
					);
					changed ||= (await cache.count(folder.path)) > have;
				}
			}

			await cache.setMailbox({
				path: folder.path,
				validity,
				next: Math.max(next, state ? state.next : 0),
				complete: (await cache.count(folder.path)) >= box.exists,
			});
			return changed;
		} finally {
			lock.release();
		}
	}

	async fetchNewest(folder: Folder, limit: number): Promise<Summary[]> {
		const client = await this.connect();
		const lock = await client.getMailboxLock(folder.path);
		try {
			await client.noop();
			const exists = client.mailbox ? client.mailbox.exists : 0;
			if (!exists) {
				return [];
			}

			const range = `${Math.max(1, exists - limit + 1)}:*`;
			const summaries: Summary[] = await this.fetchSummaries(
				client,
				folder,
				range,
				false,
			);
			return summaries.sort(
				(a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0),
			);
		} finally {
			lock.release();
		}
	}

	async fetchSummaries(
		client: ImapFlow,
		folder: Folder,
		range: string,
		byUid: boolean,
	): Promise<CachedMessage[]> {
		const summaries: CachedMessage[] = [];
		for await (const message of client.fetch(
			range,
			{
				uid: true,
				envelope: true,
				flags: true,
				internalDate: true,
				threadId: true,
				headers: ["x-uniform-type-identifier", "references"],
			},
			{uid: byUid},
		)) {
			const envelope = message.envelope ?? {};
			const from = envelope.from ? envelope.from[0] : undefined;
			const date = envelope.date ?? message.internalDate;
			summaries.push({
				id: encodeId(folder.path, message.uid),
				folder: folder.path,
				uid: message.uid,
				from: from ? from.name || from.address || "" : "",
				subject: envelope.subject ?? "",
				date: date ? new Date(date) : null,
				seen: message.flags ? message.flags.has("\\Seen") : false,
				note: isNote(message.headers),
				draft: message.flags ? message.flags.has("\\Draft") : false,
				messageId: envelope.messageId ?? "",
				inReplyTo: envelope.inReplyTo ?? "",
				references: referencesOf(message.headers),
				threadId: message.threadId ?? "",
			});
		}

		return summaries;
	}

	cache(): Promise<Cache | null> {
		if (this.closed) {
			return Promise.resolve(null);
		}

		this.opening ??= this.cachePath
			? Cache.open(this.cachePath)
			: Promise.resolve(null);
		return this.opening;
	}

	notify(folder: Folder): void {
		for (const listener of this.listeners) {
			if (listener.path === folder.path) {
				listener.onchange();
			}
		}
	}

	async sightings(): Promise<Sighting[]> {
		const folders = this.known.length ? this.known : await this.folders();
		const found: Sighting[] = [];
		const client = await this.connect();
		for (const role of ["sent", "inbox"] as const) {
			const folder = folders.find((each) => each.role === role);
			if (!folder) {
				continue;
			}

			const lock = await client.getMailboxLock(folder.path);
			try {
				const exists = client.mailbox ? client.mailbox.exists : 0;
				if (!exists) {
					continue;
				}

				const range = `${Math.max(1, exists - SIGHTINGS + 1)}:*`;
				for await (const message of client.fetch(range, {
					envelope: true,
					headers: BULK_HEADERS,
				})) {
					const bulk = isBulk(
						message.headers ? message.headers.toString("latin1") : "",
					);
					const envelope = message.envelope ?? {};
					const date = envelope.date ? new Date(envelope.date) : null;
					const people = role === "sent"
						? [
							...envelope.to ?? [],
							...envelope.cc ?? [],
							...envelope.bcc ?? [],
						]
						: envelope.from ?? [];
					for (const person of people) {
						if (person.address) {
							found.push({
								name: person.name ?? "",
								address: person.address,
								date,
								sent: role === "sent",
								bulk,
							});
						}
					}

					for (const person of role === "sent" ? envelope.from ?? [] : []) {
						if (person.address) {
							found.push({
								name: person.name ?? "",
								address: person.address,
								date,
								sent: true,
								mine: true,
							});
						}
					}
				}
			} finally {
				lock.release();
			}
		}

		await this.reselect();
		return found;
	}

	async reselect(left?: Folder): Promise<void> {
		const watched = [...this.listeners].at(-1);
		if (!watched || !this.client || watched.path === left?.path) {
			return;
		}

		const lock = await this.client.getMailboxLock(watched.path);
		lock.release();
	}

	async read(id: string): Promise<Uint8Array> {
		const cache = await this.cache();
		const kept = cache ? await cache.source(id).catch(() => null) : null;
		if (kept) {
			return kept;
		}

		this.counts.reads++;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const stalled = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				void this.dropReader();
				reject(
					new Error("The server stopped answering. Reconnecting; try again."),
				);
			}, this.readTimeout);
		});
		const fetching = this.fetchSource(id);
		fetching.catch(() => undefined);
		try {
			const source = await Promise.race([fetching, stalled]);
			void cache?.keepSource(id, decodeId(id)[0], source)
				.catch(() => undefined);
			return source;
		} finally {
			clearTimeout(timer);
		}
	}

	async answering<T>(
		work: Promise<T>,
		late?: (value: T) => unknown,
	): Promise<T> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let stalled = false;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				stalled = true;
				void this.drop();
				reject(
					new Error("The server stopped answering. Reconnecting; try again."),
				);
			}, this.readTimeout);
		});
		work.then((value) => stalled && late?.(value), () => undefined);
		try {
			return await Promise.race([work, timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	async drop(): Promise<void> {
		const client = this.client;
		this.client = null;
		this.connecting = null;
		client?.close();
	}

	async fetchSource(id: string): Promise<Uint8Array> {
		const [path, uid] = decodeId(id);
		const client = await this.connectReader();
		const lock = await client.getMailboxLock(path);
		try {
			const message = await client.fetchOne(
				String(uid),
				{source: true},
				{uid: true},
			);
			if (!message || !message.source) {
				throw new Error("That message is no longer on the server");
			}

			return message.source;
		} finally {
			lock.release();
		}
	}

	async setSeen(id: string, seen: boolean): Promise<string> {
		const [path, uid] = decodeId(id);
		const client = await this.connect();
		const lock = await client.getMailboxLock(path);
		try {
			if (seen) {
				await client.messageFlagsAdd(String(uid), ["\\Seen"], {uid: true});
			} else {
				await client.messageFlagsRemove(String(uid), ["\\Seen"], {uid: true});
			}
		} finally {
			lock.release();
		}

		const cache = await this.cache();
		await cache?.setSeen(id, seen);
		return id;
	}

	async move(id: string, to: Role | Folder): Promise<string | null> {
		const [path, uid] = decodeId(id);
		const target = typeof to === "string" ? await this.folderFor(to) : to;
		if (!target) {
			throw new Error(`This account has no ${to} folder`);
		}

		const client = await this.connect();
		const lock = await client.getMailboxLock(path);
		try {
			const result =
				await client.messageMove(String(uid), target.path, {uid: true});
			const cache = await this.cache();
			await cache?.remove([id]);
			const moved = result && result.uidMap
				? result.uidMap.get(uid)
				: undefined;
			return moved === undefined ? null : encodeId(target.path, moved);
		} finally {
			lock.release();
		}
	}

	async save(
		role: "sent" | "drafts",
		raw: Uint8Array,
		messageId?: string,
	): Promise<string | null> {
		const client = await this.connect();
		if (role === "sent" && savesSentItself(client.capabilities)) {
			return null;
		}

		const target = await this.folderFor(role);
		if (!target) {
			throw new Error(`This account has no ${role} folder`);
		}

		const flags = role === "drafts" ? ["\\Seen", "\\Draft"] : ["\\Seen"];
		const result = await client.append(target.path, Buffer.from(raw), flags);
		const uid = result && result.uid ? result.uid : null;
		if (messageId) {
			await this.removeCopies(target, messageId, uid);
		}

		if (uid) {
			await this.remember(target, uid);
		} else {
			this.stale.add(target.path);
		}

		return uid ? encodeId(target.path, uid) : null;
	}

	async removeCopies(
		folder: Folder,
		messageId: string,
		keep: number | null,
	): Promise<void> {
		const cache = await this.cache();
		const cached = cache
			? (await cache.copies(folder.path, messageId)).map(
				(id) => decodeId(id)[1],
			)
			: [];
		const client = await this.connect();
		const lock = await client.getMailboxLock(folder.path);
		let copies: number[];
		try {
			const found =
				await client.search({header: {"message-id": messageId}}, {uid: true}) ||
				[];
			const all = [...new Set([...found, ...cached])].sort((a, b) => a - b);
			copies = keep === null
				? all.slice(0, -1)
				: all.filter((uid) => uid !== keep);
			if (copies.length) {
				await client.messageDelete(copies.join(","), {uid: true});
			}
		} finally {
			lock.release();
		}

		await cache?.remove(copies.map((uid) => encodeId(folder.path, uid)));
	}

	async discardDraft(messageId: string): Promise<void> {
		const drafts = await this.folderFor("drafts");
		if (drafts) {
			await this.removeCopies(drafts, messageId, -1);
		}
	}

	async remember(folder: Folder, uid: number): Promise<void> {
		const cache = await this.cache();
		if (!cache) {
			return;
		}

		const client = await this.connect();
		const lock = await client.getMailboxLock(folder.path);
		try {
			await cache.put(
				await this.fetchSummaries(client, folder, String(uid), true),
			);
		} finally {
			lock.release();
		}
	}

	async unread(folder: Folder): Promise<number> {
		const client = await this.connect();
		const status = await client.status(folder.path, {unseen: true});
		return status && status.unseen ? status.unseen : 0;
	}

	async discard(id: string): Promise<void> {
		const [path, uid] = decodeId(id);
		const client = await this.connect();
		const lock = await client.getMailboxLock(path);
		try {
			await client.messageDelete(String(uid), {uid: true});
		} finally {
			lock.release();
		}

		const cache = await this.cache();
		await cache?.remove([id]);
	}

	listen(folder: Folder, onchange: () => unknown): () => void {
		const listener = {path: folder.path, onchange};
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	watch(folder: Folder, onchange: () => unknown): () => void {
		let stopped = false;
		const listener = {path: folder.path, onchange};
		this.listeners.add(listener);
		void this.connect().then(async (client) => {
			if (
				!stopped && (!client.mailbox || client.mailbox.path !== folder.path)
			) {
				const lock = await client.getMailboxLock(folder.path);
				lock.release();
			}
		}).catch(() => undefined);
		return () => {
			stopped = true;
			this.listeners.delete(listener);
		};
	}

	async close(): Promise<void> {
		this.closed = true;
		clearTimeout(this.retry);
		this.retry = undefined;
		const opening = this.opening;
		this.opening = null;
		const cache = opening ? await opening.catch(() => null) : null;
		await cache?.close();
		const reader = this.reader;
		this.reader = null;
		void reader?.then((client) =>
			client.logout().catch(() => client.close()), () => undefined);
		const connecting = this.connecting;
		const client = this.client;
		this.client = null;
		this.connecting = null;
		if (client) {
			await client.logout().catch(() => client.close());
		} else if (connecting) {
			await connecting.catch(() => undefined);
		}
	}

	async search(
		query: string,
		folder: Folder,
		limit = PAGE,
	): Promise<SearchResult> {
		const client = await this.connect();
		const gmail = client.capabilities.has("X-GM-EXT-1");
		const target = gmail ? await this.folderFor("archive") ?? folder : folder;
		const lock = await client.getMailboxLock(target.path);
		try {
			const uids =
				await client.search(
					gmail
						? {gmraw: query}
						: {or: [{from: query}, {subject: query}, {body: query}]},
					{uid: true},
				) || [];
			const newest = uids.sort((a, b) => a - b).slice(-limit);
			const results = newest.length
				? await this.fetchSummaries(client, target, newest.join(","), true)
				: [];
			results.sort((a, b) =>
				(b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0) || b.uid - a.uid);
			return {folder: target, results: hideNotes(target, results)};
		} finally {
			lock.release();
		}
	}

	async folderFor(role: Role): Promise<Folder | undefined> {
		const folders = this.known.length ? this.known : await this.folders();
		return folders.find((folder) => folder.role === role);
	}
}

function hideNotes(folder: Folder, list: Summary[]): Summary[] {
	return folder.name.toLowerCase() === "notes"
		? list
		: list.filter((summary) => !summary.note);
}

export function referencesOf(headers: Buffer | undefined): string[] {
	const text = headers ? headers.toString("latin1") : "";
	const field = text.match(/^references:((?:.*(?:\r?\n[ \t].*)*))/im);
	return field ? field[1].match(/<[^<>\s]+>/g) ?? [] : [];
}

export function isNote(headers: Buffer | undefined): boolean {
	return !!headers && /com\.apple\.mail-note/i.test(headers.toString("latin1"));
}

export function savesSentItself(capabilities: Map<string, unknown>): boolean {
	return capabilities.has("X-GM-EXT-1");
}

function toFolder(box: ListResponse): Folder {
	const role = box.path.toUpperCase() === "INBOX"
		? "inbox"
		: box.specialUse ? SPECIAL_USE[box.specialUse] : undefined;
	const name = role === "inbox" ? "Inbox" : box.name;
	return {name, path: box.path, role};
}

function encodeId(path: string, uid: number): string {
	return JSON.stringify([path, uid]);
}

function decodeId(id: string): [string, number] {
	return JSON.parse(id) as [string, number];
}
