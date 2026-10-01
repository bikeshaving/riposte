import {ImapFlow, type ListResponse} from "imapflow";

import {password} from "./smtp.ts";
import {
	type Folder,
	type Role,
	sortFolders,
	type Store,
	type Summary,
} from "./store.ts";

export interface IMAPConfig {
	host: string;
	port?: number;
	secure?: boolean;
	user: string;
	passwordCommand?: string;
}

const SPECIAL_USE: Record<string, Role> = {
	"\\Inbox": "inbox",
	"\\Sent": "sent",
	"\\Drafts": "drafts",
	"\\Archive": "archive",
	"\\All": "archive",
	"\\Trash": "trash",
	"\\Junk": "junk",
};

const RECENT = 200;

export class IMAPStore implements Store {
	config: IMAPConfig;
	client: ImapFlow | null;
	connecting: Promise<ImapFlow> | null;
	known: Folder[];

	constructor(config: IMAPConfig) {
		this.config = config;
		this.client = null;
		this.connecting = null;
		this.known = [];
	}

	get name(): string {
		return `${this.config.user} on ${this.config.host}`;
	}

	connect(): Promise<ImapFlow> {
		this.connecting ??= (async () => {
			const {host, port, secure = true, user, passwordCommand} = this.config;
			const client = new ImapFlow({
				host,
				port: port ?? (secure ? 993 : 143),
				secure,
				auth: {
					user,
					pass: passwordCommand ? await password(passwordCommand) : "",
				},
				logger: false,
				autoIdleDelay: 2000,
			});
			client.on("error", () => undefined);
			await client.connect();
			this.client = client;
			return client;
		})();
		return this.connecting;
	}

	async folders(): Promise<Folder[]> {
		const client = await this.connect();
		const list = await client.list();
		this.known = sortFolders(
			list
				.filter((box) => !box.flags.has("\\Noselect"))
				.map((box) => toFolder(box)),
		);
		return this.known;
	}

	async list(folder: Folder): Promise<Summary[]> {
		const client = await this.connect();
		const lock = await client.getMailboxLock(folder.path);
		try {
			const exists = client.mailbox ? client.mailbox.exists : 0;
			if (!exists) {
				return [];
			}

			const summaries: Summary[] = [];
			const range = `${Math.max(1, exists - RECENT + 1)}:*`;
			for await (const message of client.fetch(range, {
				uid: true,
				envelope: true,
				flags: true,
				internalDate: true,
			})) {
				const envelope = message.envelope ?? {};
				const from = envelope.from ? envelope.from[0] : undefined;
				const date = envelope.date ?? message.internalDate;
				summaries.push({
					id: encodeId(folder.path, message.uid),
					from: from ? from.name || from.address || "" : "",
					subject: envelope.subject ?? "",
					date: date ? new Date(date) : null,
					seen: message.flags ? message.flags.has("\\Seen") : false,
				});
			}

			return summaries.sort(
				(a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0),
			);
		} finally {
			lock.release();
		}
	}

	async read(id: string): Promise<Uint8Array> {
		const [path, uid] = decodeId(id);
		const client = await this.connect();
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
			const moved = result && result.uidMap
				? result.uidMap.get(uid)
				: undefined;
			return moved === undefined ? null : encodeId(target.path, moved);
		} finally {
			lock.release();
		}
	}

	async save(role: "sent" | "drafts", raw: Uint8Array): Promise<void> {
		const client = await this.connect();
		if (role === "sent" && savesSentItself(client.capabilities)) {
			return;
		}

		const target = await this.folderFor(role);
		if (!target) {
			throw new Error(`This account has no ${role} folder`);
		}

		const flags = role === "drafts" ? ["\\Seen", "\\Draft"] : ["\\Seen"];
		await client.append(target.path, Buffer.from(raw), flags);
	}

	watch(folder: Folder, onchange: () => unknown): () => void {
		let client: ImapFlow | null = null;
		const onexists = (event: {path: string}) => {
			if (event.path === folder.path) {
				onchange();
			}
		};

		void this.connect().then(async (connected) => {
			client = connected;
			client.on("exists", onexists);
			if (!client.mailbox || client.mailbox.path !== folder.path) {
				await client.mailboxOpen(folder.path);
			}
		});
		return () => {
			client?.off("exists", onexists);
		};
	}

	async close(): Promise<void> {
		const client = this.client;
		this.client = null;
		this.connecting = null;
		if (client) {
			await client.logout().catch(() => client.close());
		}
	}

	async folderFor(role: Role): Promise<Folder | undefined> {
		const folders = this.known.length ? this.known : await this.folders();
		return folders.find((folder) => folder.role === role);
	}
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
