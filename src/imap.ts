import {ImapFlow, type ListResponse} from "imapflow";

import {isBulk} from "./people.ts";
import {password} from "./sending.ts";
import {
	Cache,
	type CachedMessage,
	type Flags,
	type Folder,
	type Role,
	type SearchResult,
	type Sighting,
	sortFolders,
	type Store,
	type Summary,
} from "./store.ts";

export const STALLED = "The server stopped answering. Reconnecting; try again.";

type Lock = Awaited<ReturnType<ImapFlow["getMailboxLock"]>>;

interface Slot {
	client: ImapFlow;
	busy: boolean;
	used: number;
}

export interface PoolOptions {
	open(): Promise<ImapFlow>;
	size?: number;
	timeout?: number;
	check?: number;
	linger?: number;
}

export interface UseOptions {
	write?: boolean;
	select?: boolean;
	timeout?: number;
}

const DROPPED = new Set([
	"NoConnection",
	"EConnectionClosed",
	"ECONNRESET",
	"EPIPE",
]);

function dropped(err: Error): boolean {
	return DROPPED.has((err as {code?: string}).code ?? "");
}

export class Pool {
	open: () => Promise<ImapFlow>;
	size: number;
	timeout: number;
	check: number;
	linger: number;
	slots: Slot[];
	opening: number;
	waiting: Array<() => void>;
	writes: Map<string, Promise<unknown>>;
	closed: boolean;
	sweeper: ReturnType<typeof setInterval>;

	constructor({
		open,
		size = 3,
		timeout = 15_000,
		check = 240_000,
		linger = 300_000,
	}: PoolOptions) {
		this.open = open;
		this.size = size;
		this.timeout = timeout;
		this.check = check;
		this.linger = linger;
		this.slots = [];
		this.opening = 0;
		this.waiting = [];
		this.writes = new Map();
		this.closed = false;
		this.sweeper = setInterval(() => this.sweep(), 60_000);
		this.sweeper.unref?.();
	}

	get count(): number {
		return this.slots.length;
	}

	use<T>(
		path: string | null,
		work: (client: ImapFlow) => Promise<T>,
		options: UseOptions = {},
	): Promise<T> {
		if (!options.write || !path) {
			return this.run(path, work, options);
		}

		const before = this.writes.get(path) ?? Promise.resolve();
		const run = before.then(() => this.run(path, work, options));
		const settled = run.then(() => undefined, () => undefined);
		this.writes.set(path, settled);
		void settled.then(() => {
			if (this.writes.get(path) === settled) {
				this.writes.delete(path);
			}
		});
		return run;
	}

	async run<T>(
		path: string | null,
		work: (client: ImapFlow) => Promise<T>,
		options: UseOptions,
	): Promise<T> {
		try {
			return await this.once(path, work, options);
		} catch (err) {
			// A connection that dropped while it sat in the pool is found out
			// only by using it. A read goes again on a fresh one; a write
			// might have reached the server, so it doesn't.
			if (options.write || !(err instanceof Error) || !dropped(err)) {
				throw err;
			}

			return this.once(path, work, options);
		}
	}

	async once<T>(path: string | null, work: (client: ImapFlow) => Promise<T>, {
		select = true,
		timeout,
	}: UseOptions): Promise<T> {
		const slot = await this.borrow(select ? path : null);
		try {
			const lock = path && select
				? await this.within(
					slot,
					slot.client.getMailboxLock(path),
					this.timeout,
					(late: Lock) => late.release(),
				)
				: null;
			try {
				return await this.within(
					slot,
					work(slot.client),
					timeout ?? this.timeout * 4,
				);
			} finally {
				lock?.release();
			}
		} finally {
			this.giveBack(slot);
		}
	}

	async borrow(path: string | null): Promise<Slot> {
		for (;;) {
			if (this.closed) {
				throw new Error("The mail connection is closed.");
			}

			const free = this.slots.filter(
				(each) => !each.busy && each.client.usable,
			);
			const slot =
				free.find(
					(each) => each.client.mailbox && each.client.mailbox.path === path,
				) ?? free[0];
			if (slot) {
				slot.busy = true;
				if (Date.now() - slot.used < this.check) {
					return slot;
				}

				const healthy = await this.within(
					slot,
					slot.client.noop(),
					this.timeout,
				).then(() => true, () => false);
				if (healthy) {
					return slot;
				}

				this.discard(slot);
				continue;
			}

			if (this.slots.length + this.opening < this.size) {
				this.opening++;
				let client: ImapFlow;
				try {
					client = await this.opened();
				} finally {
					this.opening--;
				}

				const fresh = {client, busy: true, used: Date.now()};
				this.slots.push(fresh);
				client.on("close", () => this.remove(fresh));
				return fresh;
			}

			await new Promise<void>((resolve) => this.waiting.push(resolve));
		}
	}

	async opened(): Promise<ImapFlow> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const opening = this.open();
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				void opening.then((late) => late.close(), () => undefined);
				reject(new Error(STALLED));
			}, this.timeout * 2);
		});
		try {
			const client = await Promise.race([opening, timeout]);
			if (this.closed) {
				await client.logout().catch(() => client.close());
				throw new Error("The mail connection is closed.");
			}

			return client;
		} finally {
			clearTimeout(timer);
		}
	}

	async within<T>(
		slot: Slot,
		work: Promise<T>,
		ms: number,
		late?: (value: T) => unknown,
	): Promise<T> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let stalled = false;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				stalled = true;
				this.discard(slot);
				reject(new Error(STALLED));
			}, ms);
		});
		work.then((value) => stalled && late?.(value), () => undefined);
		try {
			return await Promise.race([work, timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	giveBack(slot: Slot): void {
		slot.busy = false;
		slot.used = Date.now();
		this.waiting.shift()?.();
	}

	remove(slot: Slot): void {
		const index = this.slots.indexOf(slot);
		if (index >= 0) {
			this.slots.splice(index, 1);
			this.waiting.shift()?.();
		}
	}

	discard(slot: Slot): void {
		this.remove(slot);
		slot.client.close();
	}

	sweep(): void {
		const now = Date.now();
		for (const slot of [...this.slots]) {
			if (!slot.busy && now - slot.used > this.linger) {
				this.remove(slot);
				void slot.client.logout().catch(() => slot.client.close());
			}
		}
	}

	drain(): void {
		for (const slot of [...this.slots]) {
			this.discard(slot);
		}
	}

	async close(): Promise<void> {
		this.closed = true;
		clearInterval(this.sweeper);
		const slots = [...this.slots];
		this.slots = [];
		for (const resolve of this.waiting.splice(0)) {
			resolve();
		}

		await Promise.all(
			slots.map((slot) =>
				slot.client.logout().catch(() => slot.client.close())),
		);
	}
}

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
const HEALTH_CHECK = 240_000;
const WAKE_TICK = 5_000;
const WAKE_GAP = 30_000;

export class IMAPStore implements Store {
	config: IMAPConfig;
	client: ImapFlow | null;
	connecting: Promise<ImapFlow> | null;
	pool: Pool;
	secret: Promise<string> | null;
	known: Folder[];
	cachePath: string | null;
	opening: Promise<Cache | null> | null;
	listeners: Set<{path: string; onchange(): unknown}>;
	closed: boolean;
	checked: number;
	heard: number;
	health: ReturnType<typeof setInterval>;
	retry: ReturnType<typeof setTimeout> | undefined;
	retries: number;
	synced: Map<string, number>;
	syncing: Map<string, Promise<boolean>>;
	stale: Set<string>;
	// Emails on their way out of a folder, and read marks on their way to
	// the server. A list read meanwhile already shows them as they will be.
	leaving: Set<string>;
	marking: Map<string, boolean>;
	starring: Map<string, boolean>;
	marks: Map<string, Promise<unknown>>;
	marked: Map<string, number>;
	stamp: number;
	counts: {connections: number; drops: number; syncs: number; reads: number};

	constructor(
		config: IMAPConfig,
		{cache = null}: {cache?: string | null} = {},
	) {
		this.config = config;
		this.client = null;
		this.connecting = null;
		this.pool = new Pool({
			open: async () => {
				const client = await this.newClient();
				await client.connect();
				this.counts.connections++;
				return client;
			},
		});
		this.secret = null;
		this.leaving = new Set();
		this.marking = new Map();
		this.starring = new Map();
		this.marks = new Map();
		this.marked = new Map();
		this.stamp = 0;
		this.known = [];
		this.cachePath = cache;
		this.opening = null;
		this.listeners = new Set();
		this.synced = new Map();
		this.syncing = new Map();
		this.stale = new Set();
		this.counts = {connections: 0, drops: 0, syncs: 0, reads: 0};
		this.closed = false;
		this.checked = Date.now();
		this.heard = Date.now();
		this.health = setInterval(() => this.tick(), WAKE_TICK);
		this.health.unref?.();
		this.retry = undefined;
		this.retries = 0;
	}

	get readTimeout(): number {
		return this.pool.timeout;
	}

	set readTimeout(ms: number) {
		this.pool.timeout = ms;
	}

	get name(): string {
		return `${this.config.user} on ${this.config.host}`;
	}

	tick(): void {
		const now = Date.now();
		const gap = now - this.checked;
		this.checked = now;
		if (gap > WAKE_GAP) {
			this.wake();
		} else if (
			this.client && this.listeners.size && now - this.heard > HEALTH_CHECK
		) {
			this.heard = now;
			void this.checkWatcher();
		}
	}

	async checkWatcher(): Promise<void> {
		const client = this.client;
		if (!client) {
			return;
		}

		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(STALLED)), this.readTimeout);
		});
		await Promise.race([client.noop(), timeout])
			.catch(() => client.close())
			.finally(() => clearTimeout(timer));
	}

	wake(): void {
		this.pool.drain();
		for (const folder of this.known) {
			this.stale.add(folder.path);
		}

		this.retries = 0;
		this.client?.close();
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
			client.on("close", () => this.forget(client));
			await client.connect();
			this.counts.connections++;
			if (this.closed) {
				await client.logout().catch(() => client.close());
				throw new Error("The mail connection is closed.");
			}

			this.client = client;
			this.heard = Date.now();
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
		client.on("close", () => this.counts.drops++);
		client.on("exists", (event: {path: string}) => {
			this.heard = Date.now();
			this.stale.add(event.path);
			for (const listener of this.listeners) {
				if (listener.path === event.path) {
					listener.onchange();
				}
			}
		});
		return client;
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
		const list = await this.pool.use(null, (client) => client.list());
		this.known = sortFolders(
			list
				.filter((box) => !box.flags.has("\\Noselect"))
				.map((box) => folderFromBox(box)),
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
			return this.pending(
				hideNotes(folder, await this.fetchNewest(folder, limit)),
			);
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

			return this.pending(hideNotes(folder, cached));
		}

		await this.sync(folder, limit);
		return this.pending(
			hideNotes(folder, await cache.list(folder.path, limit)),
		);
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

		return this.pool.use(
			folder.path,
			(client) => this.syncWith(client, cache, folder, limit),
			{write: true},
		);
	}

	async syncWith(
		client: ImapFlow,
		cache: Cache,
		folder: Folder,
		limit: number,
	): Promise<boolean> {
		await client.noop();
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

			const began = this.stamp;
			const known = await cache.flags(folder.path);
			if (known.size) {
				const oldest = Math.min(...known.keys());
				const current = new Map<number, Flags>();
				for await (const message of client.fetch(
					`${oldest}:*`,
					{uid: true, flags: true},
					{uid: true},
				)) {
					current.set(message.uid, {
						seen: !!message.flags?.has("\\Seen"),
						starred: !!message.flags?.has("\\Flagged"),
					});
				}

				const gone = [...known.keys()].filter((uid) => !current.has(uid));
				if (gone.length) {
					await cache.remove(gone.map((uid) => encodeId(folder.path, uid)));
					changed = true;
				}

				// A mark made here since this sync began is newer than what the
				// server said, so it stands.
				for (const [uid, flags] of current) {
					const id = encodeId(folder.path, uid);
					const had = known.get(uid);
					if (!had || (this.marked.get(id) ?? 0) > began) {
						continue;
					}

					if (had.seen !== flags.seen) {
						await cache.setSeen(id, flags.seen);
						changed = true;
					}

					if (had.starred !== flags.starred) {
						await cache.setStarred(id, flags.starred);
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
					await this.fetchSummaries(client, folder, `${bottom}:${top}`, false),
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
	}

	async fetchNewest(folder: Folder, limit: number): Promise<Summary[]> {
		return this.pool.use(folder.path, async (client) => {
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
		});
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
				starred: message.flags ? message.flags.has("\\Flagged") : false,
				note: isNote(message.headers),
				draft: message.flags ? message.flags.has("\\Draft") : false,
				messageId: envelope.messageId ?? "",
				inReplyTo: envelope.inReplyTo ?? "",
				references: parseReferences(message.headers),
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
		for (const role of ["sent", "inbox"] as const) {
			const folder = folders.find((each) => each.role === role);
			if (!folder) {
				continue;
			}

			await this.pool.use(folder.path, async (client) => {
				const exists = client.mailbox ? client.mailbox.exists : 0;
				if (!exists) {
					return;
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
			});
		}

		return found;
	}

	async read(id: string): Promise<Uint8Array> {
		const cache = await this.cache();
		const kept = cache ? await cache.source(id).catch(() => null) : null;
		if (kept) {
			return kept;
		}

		this.counts.reads++;
		const source = await this.fetchSource(id);
		void cache?.keepSource(id, decodeId(id)[0], source)
			.catch(() => undefined);
		return source;
	}

	async fetchSource(id: string): Promise<Uint8Array> {
		const [path, uid] = decodeId(id);
		return this.pool.use(
			path,
			async (client) => {
				const message = await client.fetchOne(
					String(uid),
					{source: true},
					{uid: true},
				);
				if (!message || !message.source) {
					throw new Error("That message is no longer on the server");
				}

				return message.source;
			},
			{timeout: this.readTimeout},
		);
	}

	pending(list: Summary[]): Summary[] {
		if (!this.leaving.size && !this.marking.size && !this.starring.size) {
			return list;
		}

		return list
			.filter((summary) => !this.leaving.has(summary.id))
			.map((summary) => {
				const seen = this.marking.get(summary.id) ?? summary.seen;
				const starred = this.starring.get(summary.id) ?? !!summary.starred;
				return seen === summary.seen && starred === !!summary.starred
					? summary
					: {...summary, seen, starred};
			});
	}

	// Marks on one email go to the server in the order they were asked for, so
	// an undo sent while the first mark is on its way can't land before it.
	setSeen(id: string, seen: boolean): Promise<string> {
		return this.setFlag(id, "\\Seen", seen);
	}

	setStarred(id: string, starred: boolean): Promise<string> {
		return this.setFlag(id, "\\Flagged", starred);
	}

	async setFlag(
		id: string,
		flag: "\\Seen" | "\\Flagged",
		on: boolean,
	): Promise<string> {
		const waiting = flag === "\\Seen" ? this.marking : this.starring;
		waiting.set(id, on);
		this.marked.set(id, ++this.stamp);
		const before = this.marks.get(id) ?? Promise.resolve();
		const mark = before.catch(() => undefined).then(() =>
			this.writeFlag(id, flag, on));
		this.marks.set(id, mark);
		try {
			await mark;
		} finally {
			if (this.marks.get(id) === mark) {
				this.marks.delete(id);
				this.marking.delete(id);
				this.starring.delete(id);
			}
		}

		return id;
	}

	async writeFlag(
		id: string,
		flag: "\\Seen" | "\\Flagged",
		on: boolean,
	): Promise<void> {
		const [path, uid] = decodeId(id);
		await this.pool.use(
			path,
			async (client) => {
				if (on) {
					await client.messageFlagsAdd(String(uid), [flag], {uid: true});
				} else {
					await client.messageFlagsRemove(String(uid), [flag], {uid: true});
				}
			},
			{write: true},
		);

		const cache = await this.cache();
		if (flag === "\\Seen") {
			await cache?.setSeen(id, on);
		} else {
			await cache?.setStarred(id, on);
		}

		this.marked.set(id, ++this.stamp);
	}

	async move(id: string, to: Role | Folder): Promise<string | null> {
		const [path, uid] = decodeId(id);
		const target = typeof to === "string" ? await this.folderFor(to) : to;
		if (!target) {
			throw new Error(`This account has no ${to} folder`);
		}

		this.leaving.add(id);
		let result: Awaited<ReturnType<ImapFlow["messageMove"]>>;
		try {
			result = await this.pool.use(
				path,
				(client) => client.messageMove(String(uid), target.path, {uid: true}),
				{write: true},
			);
			const cache = await this.cache();
			await cache?.remove([id]);
		} finally {
			this.leaving.delete(id);
		}

		const moved = result && result.uidMap ? result.uidMap.get(uid) : undefined;
		return moved === undefined ? null : encodeId(target.path, moved);
	}

	async save(
		role: "sent" | "drafts",
		raw: Uint8Array,
		messageId?: string,
		always = false,
	): Promise<string | null> {
		const itself = await this.pool.use(null, async (client) =>
			savesSentItself(client.capabilities),
		);
		if (role === "sent" && !always && itself) {
			return null;
		}

		const target = await this.folderFor(role);
		if (!target) {
			throw new Error(`This account has no ${role} folder`);
		}

		const flags = role === "drafts" ? ["\\Seen", "\\Draft"] : ["\\Seen"];
		const result = await this.pool.use(
			target.path,
			(client) => client.append(target.path, Buffer.from(raw), flags),
			{write: true, select: false},
		);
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
		const copies = await this.pool.use(
			folder.path,
			async (client) => {
				const found =
					await client.search(
						{header: {"message-id": messageId}},
						{uid: true},
					) ||
					[];
				const all = [...new Set([...found, ...cached])].sort((a, b) => a - b);
				const extra = keep === null
					? all.slice(0, -1)
					: all.filter((uid) => uid !== keep);
				if (extra.length) {
					await client.messageDelete(extra.join(","), {uid: true});
				}

				return extra;
			},
			{write: true},
		);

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

		const fetched = await this.pool.use(folder.path, (client) =>
			this.fetchSummaries(client, folder, String(uid), true),
		);
		await cache.put(fetched);
	}

	async unread(folder: Folder): Promise<number> {
		const status = await this.pool.use(null, (client) =>
			client.status(folder.path, {unseen: true}),
		);
		return status && status.unseen ? status.unseen : 0;
	}

	async discard(id: string): Promise<void> {
		const [path, uid] = decodeId(id);
		await this.pool.use(
			path,
			(client) => client.messageDelete(String(uid), {uid: true}),
			{write: true},
		);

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
		clearInterval(this.health);
		clearTimeout(this.retry);
		this.retry = undefined;
		const opening = this.opening;
		this.opening = null;
		const cache = opening ? await opening.catch(() => null) : null;
		await cache?.close();
		void this.pool.close();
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
		const gmail = await this.pool.use(null, async (client) =>
			client.capabilities.has("X-GM-EXT-1"),
		);
		const target = gmail ? await this.folderFor("archive") ?? folder : folder;
		return this.pool.use(target.path, async (client) => {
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
		});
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

export function parseReferences(headers: Buffer | undefined): string[] {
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

function folderFromBox(box: ListResponse): Folder {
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
