import {randomUUID} from "node:crypto";
import {existsSync} from "node:fs";
import {
	mkdir,
	readdir,
	readFile,
	rename,
	stat,
	writeFile,
} from "node:fs/promises";
import {hostname} from "node:os";
import {basename, join} from "node:path";

import PostalMime from "postal-mime";

export interface Summary {
	id: string;
	from: string;
	subject: string;
	date: Date | null;
	seen: boolean;
}

export interface Folder {
	name: string;
	path: string;
}

export class LocalStore {
	root: string;

	constructor(root: string) {
		this.root = root;
	}

	async folders(): Promise<Folder[]> {
		const folders: Folder[] = [];
		if (await holdsMail(this.root)) {
			folders.push({name: "Inbox", path: this.root});
		}

		const entries = await readdir(this.root, {withFileTypes: true});
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			const path = join(this.root, entry.name);
			if (
				entry.isDirectory() &&
				!["cur", "new", "tmp"].includes(entry.name) &&
				await holdsMail(path)
			) {
				folders.push({name: entry.name.replace(/^\./, ""), path});
			}
		}

		return folders;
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

	async markSeen(id: string): Promise<string> {
		if (isSeen(id) || !isMaildirFile(id)) {
			return id;
		}

		const name = basename(id);
		const [unique, info = "2,"] = name.split(":");
		const flags = [...new Set(info.replace(/^2,/, "") + "S")].sort().join("");
		const next = join(id, "..", "..", "cur", `${unique}:2,${flags}`);
		await rename(id, next);
		return next;
	}

	async save(
		folderName: string,
		raw: Uint8Array,
		{seen = true}: {seen?: boolean} = {},
	): Promise<string> {
		const path = join(this.root, folderName);
		for (const sub of ["cur", "new", "tmp"]) {
			await mkdir(join(path, sub), {recursive: true});
		}

		const unique = `${Date.now()}.${randomUUID()}.${hostname()}`;
		const temporary = join(path, "tmp", unique);
		const final = seen
			? join(path, "cur", `${unique}:2,S`)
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

function isMaildirFile(file: string): boolean {
	return /[\\/](cur|new)[\\/][^\\/]+$/.test(file);
}

function isSeen(file: string): boolean {
	if (!isMaildirFile(file)) {
		return true;
	}

	const info = basename(file).split(":")[1] ?? "";
	return info.startsWith("2,") && info.includes("S");
}
