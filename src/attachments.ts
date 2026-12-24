import {execFile} from "node:child_process";
import {accessSync, constants, existsSync} from "node:fs";
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import {homedir, tmpdir} from "node:os";
import {basename, extname, join, resolve} from "node:path";
import {pathToFileURL} from "node:url";

import {detectMimeType} from "nodemailer/lib/mime-funcs/mime-types";

import {openExternal} from "./links.ts";
import {findPart, type InlinePart} from "./message.ts";

export interface Attachment {
	filename: string;
	mimeType: string;
	size: number;
	content: Uint8Array;
}

const RISKY = new Set([
	".app",
	".applescript",
	".bat",
	".cmd",
	".com",
	".command",
	".cpl",
	".dmg",
	".exe",
	".hta",
	".jar",
	".js",
	".jse",
	".lnk",
	".msi",
	".pkg",
	".ps1",
	".scpt",
	".scr",
	".sh",
	".svg",
	".svgz",
	".terminal",
	".tool",
	".vbe",
	".vbs",
	".workflow",
	".wsf",
]);

const EXTENSIONS: Record<string, string> = {
	"application/pdf": ".pdf",
	"application/zip": ".zip",
	"application/ics": ".ics",
	"text/calendar": ".ics",
	"text/plain": ".txt",
	"text/html": ".html",
	"text/csv": ".csv",
	"image/png": ".png",
	"image/jpeg": ".jpg",
	"image/gif": ".gif",
	"image/webp": ".webp",
	"message/rfc822": ".eml",
};

const NAMES: Record<string, string> = {
	"text/rfc822-headers": "original-headers.txt",
	"message/delivery-status": "delivery-status.txt",
	"message/rfc822": "message.eml",
};

export function safeName(
	attachment: Pick<Attachment, "filename" | "mimeType">,
): string {
	const base = attachment.filename
		.replace(/[\u0000-\u001f\u007f/\\:]/g, "_")
		.replace(/[*?"<>|]/g, "")
		.replace(/^[.\s]+|[.\s]+$/g, "")
		.slice(0, 200);
	return base ||
		NAMES[attachment.mimeType] ||
		`attachment${EXTENSIONS[attachment.mimeType] ?? ""}`;
}

export function isRisky(name: string): boolean {
	return RISKY.has(extname(name).toLowerCase());
}

export function formatSize(bytes: number): string {
	if (bytes < 1000) {
		return `${bytes} B`;
	}

	const units = ["KB", "MB", "GB"];
	let value = bytes / 1000;
	let unit = 0;
	while (value >= 1000 && unit < units.length - 1) {
		value /= 1000;
		unit++;
	}

	return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

function quarantine(path: string): Promise<void> {
	if (process.platform !== "darwin") {
		return Promise.resolve();
	}

	const stamp = Math.floor(Date.now() / 1000).toString(16);
	return new Promise((resolve) => {
		execFile(
			"xattr",
			["-w", "com.apple.quarantine", `0081;${stamp};riposte;`, path],
			() => resolve(),
		);
	});
}

export function downloadsDirectory(home = homedir()): string {
	const downloads = join(home, "Downloads");
	return existsSync(downloads) ? downloads : home;
}

export function freePath(directory: string, name: string): string {
	const extension = extname(name);
	const stem = name.slice(0, name.length - extension.length);
	let path = join(directory, name);
	for (let n = 1; existsSync(path); n++) {
		path = join(directory, `${stem} (${n})${extension}`);
	}

	return path;
}

/**
 * Where a saved attachment goes: the folder riposte started in, as a
 * command-line tool saves, unless that's the home folder, where files
 * would pile up, or a folder that can't be written to.
 */
export function saveDirectory(cwd = process.cwd(), home = homedir()): string {
	if (resolve(cwd) === resolve(home)) {
		return downloadsDirectory(home);
	}

	try {
		accessSync(cwd, constants.W_OK);
		return cwd;
	} catch (error) {
		const code = (error as {code?: string}).code ?? "";
		if (!["EACCES", "EPERM", "EROFS", "ENOENT"].includes(code)) {
			throw error;
		}

		return downloadsDirectory(home);
	}
}

/** The folder the Attach field starts in, as it's written there. */
export function attachStart(cwd = process.cwd(), home = homedir()): string {
	return resolve(cwd) === resolve(home) ? "~/" : "";
}

export async function saveAttachment(
	attachment: Attachment,
	directory = saveDirectory(),
): Promise<string> {
	await mkdir(directory, {recursive: true});
	const path = freePath(directory, safeName(attachment));
	await writeFile(path, attachment.content, {flag: "wx", mode: 0o644});
	await quarantine(path);
	return path;
}

// Where opened attachments are written for another app to show, made on
// the first one opened and deleted when riposte quits.
let scratch: Promise<string> | null = null;

/** Deletes the attachments written for other apps, when riposte quits. */
export async function removeOpened(): Promise<void> {
	const made = scratch;
	scratch = null;
	if (made) {
		await rm(await made, {recursive: true, force: true});
	}
}

export async function openAttachment(
	attachment: Attachment,
	open: (url: URL) => unknown = openExternal,
): Promise<string> {
	const name = safeName(attachment);
	if (isRisky(name)) {
		throw new Error(`riposte won't open ${extname(name)} files. s saves it.`);
	}

	scratch ??= mkdtemp(join(tmpdir(), "riposte-attachments-"));
	const directory = await scratch;
	const path = freePath(directory, name);
	await writeFile(path, attachment.content, {flag: "wx", mode: 0o600});
	await quarantine(path);
	open(pathToFileURL(path));
	return path;
}

export async function imageAt(
	src: string,
	parts: InlinePart[],
	alt = "",
): Promise<Attachment> {
	let content: Uint8Array;
	let mimeType: string;
	if (/^cid:/i.test(src)) {
		const part = findPart(parts, src);
		if (!part) {
			throw new Error("That image isn't in the email.");
		}

		({content, mimeType} = part);
	} else {
		const response = await fetch(src);
		if (!response.ok) {
			throw new Error(`Couldn't get the image: ${response.status}`);
		}

		content = new Uint8Array(await response.arrayBuffer());
		mimeType = (response.headers.get("content-type") ?? "").split(";")[0]
			.trim();
	}

	const path = /^https?:/i.test(src) ? new URL(src).pathname : "";
	const last = decodeURIComponent(path.split("/").pop() ?? "");
	const extension = EXTENSIONS[mimeType] ?? "";
	const named = alt.trim().slice(0, 60) || "image";
	const filename = extname(last) ? last : `${named}${extension}`;
	return {filename, mimeType, size: content.length, content};
}

export function fileType(attachment: Attachment): string {
	const extension = extname(safeName(attachment)).slice(1);
	if (extension && extension.length <= 5) {
		return extension.toUpperCase();
	}

	return attachment.mimeType.split("/")[1]?.toUpperCase() ?? "";
}

export function tildePath(path: string, home = homedir()): string {
	return path.startsWith(home + "/") ? `~${path.slice(home.length)}` : path;
}

/** A typed path as a full one: ~ is home, and the rest starts at `cwd`. */
export function expandPath(
	path: string,
	home = homedir(),
	cwd = process.cwd(),
): string {
	return path === "~" || path.startsWith("~/")
		? home + path.slice(1)
		: resolve(cwd, path);
}

// Most servers refuse an email over 25 MB, and base64 adds a third.
export const SEND_LIMIT = 25 * 1024 * 1024 * 3 / 4;

export async function readAttachment(
	path: string,
	home = homedir(),
	cwd = process.cwd(),
): Promise<Attachment> {
	const full = expandPath(path.trim(), home, cwd);
	const info = await stat(full).catch(() => null);
	if (!info) {
		throw new Error(`No file at ${path.trim()}`);
	}

	if (!info.isFile()) {
		throw new Error(`${path.trim()} is a folder, not a file`);
	}

	const content = new Uint8Array(await readFile(full));
	const filename = basename(full);
	return {
		filename,
		mimeType: detectMimeType(filename),
		size: content.length,
		content,
	};
}

export interface PathChoice {
	name: string;
	path: string;
	folder: boolean;
}

const CHOICES = 8;

/**
 * Files and folders that complete a path being typed, folders ending in /.
 * A name with no folder before it completes in the folder riposte started in.
 */
export async function completePath(
	typed: string,
	home = homedir(),
	cwd = process.cwd(),
): Promise<PathChoice[]> {
	const at = typed.lastIndexOf("/");
	const parent = typed.slice(0, at + 1);
	const prefix = typed.slice(at + 1).toLowerCase();
	const directory = expandPath(parent || ".", home, cwd);
	const entries = await readdir(directory, {withFileTypes: true})
		.catch(() => []);
	const choices: PathChoice[] = [];
	for (const entry of entries) {
		const name = entry.name;
		if (
			!name.toLowerCase().startsWith(prefix) ||
			(name.startsWith(".") && !prefix.startsWith("."))
		) {
			continue;
		}

		let folder = entry.isDirectory();
		if (entry.isSymbolicLink()) {
			const info = await stat(join(directory, name))
				.catch(() => null);
			if (!info) {
				continue;
			}

			folder = info.isDirectory();
		}

		choices.push({name, path: parent + name + (folder ? "/" : ""), folder});
	}

	return choices.sort((a, b) => a.name.localeCompare(b.name)).slice(0, CHOICES);
}

export type AttachmentAction = "open" | "save";

export async function actOnAttachment(
	attachment: Attachment,
	action: AttachmentAction,
	open?: (url: URL) => unknown,
): Promise<string> {
	if (action === "open") {
		await openAttachment(attachment, open);
		return `Opened ${safeName(attachment)}.`;
	}

	return `Saved to ${tildePath(await saveAttachment(attachment))}.`;
}
