import {randomUUID} from "node:crypto";
import {existsSync} from "node:fs";
import {
	mkdir,
	readdir,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import {hostname} from "node:os";
import {basename, join} from "node:path";

import PostalMime from "postal-mime";

import {isBulk} from "./contacts.ts";
import {readMessage} from "./message.ts";
import {
	type Folder,
	type MailEvent,
	type Role,
	type SearchResult,
	type Sighting,
	sortFolders,
	type Store,
	type Summary,
} from "./store.ts";

export type {Folder, Summary};

const CALENDAR_PART = /content-type:\s*(text\/calendar|application\/ics)/i;

const FOLDER_NAMES: Record<Role, string> = {
	inbox: "Inbox",
	flagged: "Starred",
	sent: "Sent",
	drafts: "Drafts",
	archive: "Archive",
	trash: "Trash",
	junk: "Junk",
};

export class LocalStore implements Store {
	root: string;

	constructor(root: string) {
		this.root = root;
	}

	get name(): string {
		return this.root;
	}

	async folders(): Promise<Folder[]> {
		const folders: Folder[] = [];
		if (await holdsMail(this.root)) {
			folders.push({name: "Inbox", path: this.root, role: "inbox"});
		}

		const entries = await readdir(this.root, {withFileTypes: true});
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			const path = join(this.root, entry.name);
			if (
				entry.isDirectory() &&
				!["cur", "new", "tmp"].includes(entry.name) &&
				await holdsMail(path)
			) {
				const name = entry.name.replace(/^\./, "");
				folders.push({name, path, role: roleOf(name)});
			}
		}

		return sortFolders(folders);
	}

	async list(folder: Folder): Promise<Summary[]> {
		const files = await messageFiles(folder.path);
		const summaries = await Promise.all(
			files.map(async (file) => {
				const email = await PostalMime.parse(await readFile(file));
				const date = email.date ? new Date(email.date) : null;
				return {
					id: file,
					from: email.from?.name || email.from?.address || "",
					subject: email.subject ?? "",
					date: date && !Number.isNaN(date.getTime()) ? date : null,
					seen: isSeen(file),
					draft: hasFlag(file, "D"),
				};
			}),
		);
		return summaries.sort(
			(a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0),
		);
	}

	read(id: string): Promise<Uint8Array> {
		return readFile(id);
	}

	async search(query: string, folder: Folder): Promise<SearchResult> {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		const found: Summary[] = [];
		for (const summary of await this.list(folder)) {
			const email = await PostalMime.parse(await readFile(summary.id));
			const text = [
				summary.from,
				email.from?.address ?? "",
				summary.subject,
				email.text ?? email.html ?? "",
			].join(" ").toLowerCase();
			if (words.every((word) => text.includes(word))) {
				found.push(summary);
			}
		}

		return {folder, results: found};
	}

	async setSeen(id: string, seen: boolean): Promise<string> {
		if (isSeen(id) === seen || !isMaildirFile(id)) {
			return id;
		}

		const [unique, info = "2,"] = basename(id).split(":");
		const others = info.replace(/^2,/, "").replace("S", "");
		const flags = [...new Set(others + (seen ? "S" : ""))].sort().join("");
		const next = join(id, "..", "..", "cur", `${unique}:2,${flags}`);
		await rename(id, next);
		return next;
	}

	async move(id: string, to: Role | Folder): Promise<string> {
		const path = typeof to === "string"
			? join(this.root, FOLDER_NAMES[to])
			: to.path;
		for (const sub of ["cur", "new", "tmp"]) {
			await mkdir(join(path, sub), {recursive: true});
		}

		const name = isMaildirFile(id)
			? basename(id)
			: `${Date.now()}.${randomUUID()}.${hostname()}:2,S`;
		const next = join(path, "cur", name);
		await rename(id, next);
		return next;
	}

	async save(
		role: "sent" | "drafts",
		raw: Uint8Array,
		messageId?: string,
	): Promise<string> {
		const saved = await this.saveTo(FOLDER_NAMES[role], raw, {
			draft: role === "drafts",
		});
		if (messageId) {
			for (const file of await messageFiles(
				join(this.root, FOLDER_NAMES[role]),
			)) {
				if (file !== saved && messageIdOf(await readFile(file)) === messageId) {
					await rm(file, {force: true});
				}
			}
		}

		return saved;
	}

	async sightings(): Promise<Sighting[]> {
		const found: Sighting[] = [];
		for (const folder of await this.folders()) {
			if (
				folder.role === "junk" ||
				folder.role === "trash" ||
				folder.role === "drafts"
			) {
				continue;
			}

			const sent = folder.role === "sent";
			for (const file of await messageFiles(folder.path)) {
				const email = await PostalMime.parse(headerOf(await readFile(file)));
				const date = email.date ? new Date(email.date) : null;
				const when = date && !Number.isNaN(date.getTime()) ? date : null;
				const people = sent
					? [...email.to ?? [], ...email.cc ?? [], ...email.bcc ?? []]
					: email.from ? [email.from] : [];
				const bulk = isBulk(
					email.headers.map((header) => `${header.key}: ${header.value}`)
						.join("\n"),
				);
				for (const person of people.flatMap((entry) =>
					"group" in entry && entry.group ? entry.group : [entry],
				)) {
					const {name, address} = person as {name: string; address?: string};
					if (address) {
						found.push({name, address, date: when, sent, bulk});
					}
				}
			}
		}

		return found;
	}

	async events(): Promise<MailEvent[]> {
		const found: MailEvent[] = [];
		for (const folder of await this.folders()) {
			if (["junk", "trash", "drafts", "sent"].includes(folder.role ?? "")) {
				continue;
			}

			for (const file of await messageFiles(folder.path)) {
				const raw = await readFile(file);
				if (!CALENDAR_PART.test(raw.toString("latin1"))) {
					continue;
				}

				const message = await readMessage(raw);
				if (message.calendar) {
					const date = new Date(message.date);
					found.push({
						id: file,
						from: message.from,
						subject: message.subject,
						date: Number.isNaN(date.getTime()) ? null : date,
						calendar: message.calendar,
					});
				}
			}
		}

		return found;
	}

	async unread(folder: Folder): Promise<number> {
		return (await this.list(folder)).filter((summary) => !summary.seen).length;
	}

	async discard(id: string): Promise<void> {
		await rm(id, {force: true});
	}

	async close(): Promise<void> {}

	async saveTo(
		folderName: string,
		raw: Uint8Array,
		{seen = true, draft = false}: {seen?: boolean; draft?: boolean} = {},
	): Promise<string> {
		const path = join(this.root, folderName);
		for (const sub of ["cur", "new", "tmp"]) {
			await mkdir(join(path, sub), {recursive: true});
		}

		const unique = `${Date.now()}.${randomUUID()}.${hostname()}`;
		const temporary = join(path, "tmp", unique);
		const flags = `${draft ? "D" : ""}${seen ? "S" : ""}`;
		const final = flags
			? join(path, "cur", `${unique}:2,${flags}`)
			: join(path, "new", unique);
		await writeFile(temporary, raw);
		await rename(temporary, final);
		return final;
	}
}

async function holdsMail(path: string): Promise<boolean> {
	if (existsSync(join(path, "cur")) || existsSync(join(path, "new"))) {
		return true;
	}

	const entries = await readdir(path).catch(() => []);
	return entries.some((name) => name.endsWith(".eml"));
}

async function messageFiles(path: string): Promise<string[]> {
	const files: string[] = [];
	for (const sub of ["cur", "new"]) {
		const dir = join(path, sub);
		if (existsSync(dir)) {
			for (const name of await readdir(dir)) {
				if (!name.startsWith(".")) {
					files.push(join(dir, name));
				}
			}
		}
	}

	for (const name of await readdir(path)) {
		if (name.endsWith(".eml") && (await stat(join(path, name))).isFile()) {
			files.push(join(path, name));
		}
	}

	return files;
}

function roleOf(name: string): Role | undefined {
	const lower = name.toLowerCase();
	return (Object.keys(FOLDER_NAMES) as Role[]).find(
		(role) => FOLDER_NAMES[role].toLowerCase() === lower ||
			(role === "sent" && lower === "sent items") ||
			(role === "trash" && lower === "deleted items"),
	);
}

function isMaildirFile(file: string): boolean {
	return /[\\/](cur|new)[\\/][^\\/]+$/.test(file);
}

function hasFlag(file: string, flag: string): boolean {
	const info = basename(file).split(":")[1] ?? "";
	return isMaildirFile(file) && info.startsWith("2,") && info.includes(flag);
}

function isSeen(file: string): boolean {
	if (!isMaildirFile(file)) {
		return true;
	}

	const info = basename(file).split(":")[1] ?? "";
	return info.startsWith("2,") && info.includes("S");
}

function headerOf(raw: Uint8Array): Uint8Array {
	const text = Buffer.from(raw.subarray(0, 65536)).toString("latin1");
	const end = text.search(/\r?\n\r?\n/);
	return end < 0 ? raw : raw.subarray(0, end + 2);
}

function messageIdOf(raw: Uint8Array): string {
	const text = Buffer.from(raw).toString("latin1");
	const end = text.search(/\r?\n\r?\n/);
	const head = (end < 0 ? text : text.slice(0, end)).replace(
		/\r?\n[ \t]+/g,
		" ",
	);
	const match = /^message-id:\s*(\S+)/im.exec(head);
	return match ? match[1] : "";
}
