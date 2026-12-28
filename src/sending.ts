import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";

import {ImapFlow} from "imapflow";
import {Marked, type Tokens} from "marked";
import {createTransport} from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";

import type {Attachment} from "./attachments.ts";
import {readOutbox, saveOutbox, storedSecret} from "./config.ts";
import type {IMAPConfig} from "./imap.ts";
import {formatDateTime, type Message} from "./message.ts";

export interface Draft {
	to: string;
	cc: string;
	bcc?: string;
	subject: string;
	body: string;
	inReplyTo: string;
	references: string;
	saved: string;
	savedAt?: Date;
	messageId: string;
	from?: string;
	attachments?: Attachment[];
}

export function emptyDraft(): Draft {
	return {
		to: "",
		cc: "",
		subject: "",
		body: "",
		inReplyTo: "",
		references: "",
		saved: "",
		messageId: "",
	};
}

export function replyDraft(message: Message, original = message.text): Draft {
	const quoted = original
		.trimEnd()
		.split(/\r?\n/)
		.map((line) => (line ? `> ${line}` : ">"))
		.join("\n");
	const date = new Date(message.date);
	const when = Number.isNaN(date.getTime())
		? ""
		: `On ${formatDateTime(date)}, `;
	return {
		to: message.replyTo || message.from,
		cc: "",
		subject: /^re:/i.test(message.subject)
			? message.subject
			: `Re: ${message.subject}`,
		body: `\n\n${when}${message.from || "someone"} wrote:\n${quoted}\n`,
		inReplyTo: message.messageId,
		references: [message.references, message.messageId]
			.filter(Boolean)
			.join(" "),
		saved: "",
		messageId: "",
	};
}

export function draftFrom(message: Message, saved: string): Draft {
	return {
		to: message.to,
		cc: message.cc,
		bcc: message.bcc || undefined,
		subject: message.subject,
		body: message.text.replace(/\r\n/g, "\n").trimEnd(),
		inReplyTo: message.inReplyTo ?? "",
		references: message.references,
		saved,
		messageId: message.messageId,
		from: message.from,
		attachments: [...message.attachments ?? []],
	};
}

export function replyAllDraft(
	message: Message,
	me: string[],
	original = message.text,
): Draft {
	const draft = replyDraft(message, original);
	const mine = new Set(me.map(parseAddress));
	const seen = new Set<string>();
	const keep = (list: string) => splitAddresses(list).filter((entry) => {
		const address = parseAddress(entry);
		if (!address || mine.has(address) || seen.has(address)) {
			return false;
		}

		seen.add(address);
		return true;
	});
	const to = keep(draft.to);
	const cc = keep([message.to, message.cc].filter(Boolean).join(", "));
	return {...draft, to: to.join(", "), cc: cc.join(", ")};
}

export function forwardDraft(message: Message, original = message.text): Draft {
	const header = [
		"---------- Forwarded message ---------",
		`From: ${message.from}`,
		message.date && `Date: ${message.date}`,
		`Subject: ${message.subject}`,
		message.to && `To: ${message.to}`,
		message.cc && `Cc: ${message.cc}`,
	].filter(Boolean).join("\n");
	return {
		...emptyDraft(),
		subject: /^fwd?:/i.test(message.subject)
			? message.subject
			: `Fwd: ${message.subject}`,
		body: `\n\n${header}\n\n${original.trimEnd()}\n`,
		attachments: [...message.attachments ?? []],
	};
}

export function splitAddresses(list: string): string[] {
	const out: string[] = [];
	let current = "";
	let quoted = false;
	let angle = false;
	for (const char of list) {
		if (char === '"') {
			quoted = !quoted;
		} else if (char === "<" && !quoted) {
			angle = true;
		} else if (char === ">" && !quoted) {
			angle = false;
		}

		if (char === "," && !quoted && !angle) {
			if (current.trim()) {
				out.push(current.trim());
			}

			current = "";
		} else {
			current += char;
		}
	}

	if (current.trim()) {
		out.push(current.trim());
	}

	return out;
}

export function splitChips(list: string): {chips: string[]; rest: string} {
	const chips: string[] = [];
	let start = 0;
	let quoted = false;
	let angle = false;
	for (let i = 0; i < list.length; i++) {
		const char = list[i];
		if (char === '"') {
			quoted = !quoted;
		} else if (char === "<" && !quoted) {
			angle = true;
		} else if (char === ">" && !quoted) {
			angle = false;
		} else if (char === "," && !quoted && !angle) {
			let end = i + 1;
			while (list[end] === " ") {
				end++;
			}

			chips.push(list.slice(start, end));
			start = end;
			i = end - 1;
		}
	}

	return {chips, rest: list.slice(start)};
}

export function parseAddress(entry: string): string {
	const match = entry.match(/<([^>]+)>/);
	return (match ? match[1] : entry).trim().toLowerCase();
}

/** The email's HTML. A line written on its own line stays on its own line. */
export function messageHTML(markdown: string): string {
	return (
		"<!DOCTYPE html><html><body>" +
		'<div style="overflow-wrap: anywhere; word-break: break-word">' +
		renderMarkdown(markdown, {breaks: true}) +
		"</div></body></html>"
	);
}

const TABLE_STYLE = "border-collapse: collapse";
const CELL_STYLE = "border: 1px solid #d0d0d0; padding: 4px 8px";
const NOTES_STYLE = "font-size: smaller; color: #555555";

export interface MarkdownOptions {
	breaks?: boolean;
	textOnly?: boolean;
}

export function renderMarkdown(
	markdown: string,
	{breaks = false, textOnly = false}: MarkdownOptions = {},
): string {
	const definitions = new Map<string, string>();
	const order: string[] = [];
	const renderer = new Marked({
		gfm: true,
		breaks,
		async: false,
		renderer: {
			checkbox({checked}: Tokens.Checkbox) {
				return checked ? "☑ " : "☐ ";
			},
			// An address written <ada@example.com> keeps its angle brackets,
			// which Markdown would otherwise drop from an autolink.
			link({href, raw, text}: Tokens.Link) {
				return raw.startsWith("<") && href.startsWith("mailto:")
					? `&lt;<a href="${href}">${text}</a>&gt;`
					: false;
			},
			...textOnly
				? {html: ({text}: Tokens.HTML | Tokens.Tag) => escapeHTML(text)}
				: {},
		},
		extensions: [
			{
				name: "footnoteDefinition",
				level: "block",
				start: (src: string) => {
					const at = src.search(/^\[\^[^\]\s]+\]:/m);
					return at < 0 ? undefined : at;
				},
				tokenizer(src: string) {
					const match = src.match(
						/^\[\^([^\]\s]+)\]:[ \t]*([^\n]*(?:\n(?: {2,}|\t)[^\n]*)*)(?:\n|$)/,
					);
					if (!match) {
						return undefined;
					}

					definitions.set(match[1], match[2].replace(/\n\s+/g, " ").trim());
					return {type: "footnoteDefinition", raw: match[0]};
				},
				renderer: () => "",
			},
			{
				name: "footnoteReference",
				level: "inline",
				start: (src: string) => {
					const at = src.indexOf("[^");
					return at < 0 ? undefined : at;
				},
				tokenizer(src: string) {
					const match = src.match(/^\[\^([^\]\s]+)\](?!:)/);
					return match
						? {type: "footnoteReference", raw: match[0], id: match[1]}
						: undefined;
				},
				renderer(token: Tokens.Generic) {
					if (!definitions.has(token.id)) {
						return escapeHTML(token.raw);
					}

					if (!order.includes(token.id)) {
						order.push(token.id);
					}

					return `<sup>${order.indexOf(token.id) + 1}</sup>`;
				},
			},
		],
	});
	const body = (renderer.parse(markdown) as string)
		.replace(/<table>/g, `<table style="${TABLE_STYLE}">`)
		.replace(/<(th|td)( align="(\w+)")?>/g, (_, cell, _align, align) =>
			`<${cell} style="${CELL_STYLE}${
				align ? `; text-align: ${align}` : ""
			}">`);
	if (!order.length) {
		return body;
	}

	const notes = order.map((id) =>
		`<li>${renderer.parseInline(definitions.get(id) ?? "") as string}</li>`,
	);
	return `${body}<hr><ol style="${NOTES_STYLE}">${notes.join("")}</ol>`;
}

function escapeHTML(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

export interface Outgoing {
	raw: Uint8Array;

	/** The email with its Bcc line, for Drafts and Sent. Never delivered. */
	copy?: Uint8Array;
	from: string;
	recipients: string[];
	messageId: string;
}

export async function buildMessage(
	draft: Draft,
	account: string,
	date = new Date(),
): Promise<Outgoing> {
	const from = draft.from || account;
	const html = messageHTML(draft.body);
	draft.messageId ||= newMessageId(from);
	const bcc = draft.bcc?.trim() || undefined;
	const compile = () =>
		new MailComposer({
			from,
			to: draft.to,
			cc: draft.cc || undefined,
			bcc,
			subject: draft.subject,
			date,
			text: draft.body,
			html,
			inReplyTo: draft.inReplyTo || undefined,
			references: draft.references || undefined,
			messageId: draft.messageId,
			attachments: (draft.attachments ?? []).map((file) => ({
				filename: file.filename,
				contentType: file.mimeType,
				content: Buffer.from(file.content),
			})),
		}).compile();
	const node = compile();
	const envelope = node.getEnvelope();
	const outgoing: Outgoing = {
		raw: await node.build(),
		from: envelope.from || "",
		recipients: envelope.to,
		messageId: draft.messageId,
	};
	if (bcc) {
		// The delivered email leaves the Bcc line out. The copy keeps it, so
		// a draft opens with it and Sent shows who was copied.
		const kept = compile();
		kept.keepBcc = true;
		outgoing.copy = await kept.build();
	}

	return outgoing;
}

export function newMessageId(from: string): string {
	return `<${randomUUID()}@${senderDomain(from)}>`;
}

function senderDomain(from: string): string {
	const match = /@([^\s>]+)>?\s*$/.exec(from);
	return match ? match[1] : "riposte.invalid";
}

export interface SMTPConfig {
	host: string;
	port?: number;
	secure?: boolean;
	requireTLS?: boolean;
	user?: string;
	passwordCommand?: string;

	/** The password itself, kept only in memory, for an incognito account. */
	password?: string;
}

export async function password(
	command: string,
	timeout = 60_000,
): Promise<string> {
	const stored = await storedSecret(command);
	if (stored !== undefined) {
		return stored;
	}

	try {
		return await runOnce(command, timeout);
	} catch (error) {
		if (error instanceof LostExit) {
			return await runOnce(command, timeout);
		}

		throw error;
	}
}

class LostExit extends Error {}

function runOnce(command: string, timeout: number): Promise<string> {
	return new Promise((resolve, reject) => {
		// Windows has no sh; its own shell runs the command there.
		const child = process.platform === "win32"
			? spawn(command, {shell: true, stdio: ["ignore", "pipe", "pipe"]})
			: spawn("sh", ["-c", command], {stdio: ["ignore", "pipe", "pipe"]});
		let stdout = "";
		let stderr = "";
		let exited = 0;
		child.stdout.on("data", (chunk) => stdout += chunk);
		child.stderr.on("data", (chunk) => stderr += chunk);
		const timer = setTimeout(() => {
			finish();
			child.kill();
			reject(
				new Error(
					`The password command did not finish in ${timeout / 1000} s.`,
				),
			);
		}, timeout);
		const watch = setInterval(() => {
			if (child.exitCode !== null && ++exited > 4) {
				finish();
				reject(new LostExit("The password command's output was lost."));
			}
		}, 250);

		function finish(): void {
			clearTimeout(timer);
			clearInterval(watch);
		}

		child.on("error", (error) => {
			finish();
			reject(error);
		});
		child.on("close", (code) => {
			finish();
			if (code === 0) {
				resolve(stdout.replace(/\r?\n$/, ""));
			} else {
				reject(
					new Error(
						stderr.trim() || `The password command failed (exit ${code}).`,
					),
				);
			}
		});
	});
}

export async function checkSMTP(
	smtp: SMTPConfig,
	secret: string,
): Promise<void> {
	const transport = createTransport({
		host: smtp.host,
		port: smtp.port ?? (smtp.secure ? 465 : 587),
		secure: smtp.secure ?? false,
		requireTLS: smtp.requireTLS ?? false,
		connectionTimeout: 15_000,
		greetingTimeout: 15_000,
		auth: {user: smtp.user ?? "", pass: secret},
	});
	try {
		await transport.verify();
	} finally {
		transport.close();
	}
}

export async function deliver(
	smtp: SMTPConfig,
	message: Outgoing,
): Promise<void> {
	const transport = createTransport({
		host: smtp.host,
		port: smtp.port ?? (smtp.secure ? 465 : 587),
		secure: smtp.secure ?? false,
		requireTLS: smtp.requireTLS ?? false,
		connectionTimeout: 15_000,
		greetingTimeout: 15_000,
		socketTimeout: 60_000,
		auth: smtp.user
			? {
				user: smtp.user,
				pass: smtp.passwordCommand
					? await password(smtp.passwordCommand)
					: smtp.password,
			}
			: undefined,
	});
	try {
		await transport.sendMail({
			envelope: {from: message.from, to: message.recipients},
			raw: Buffer.from(message.raw),
		});
	} finally {
		transport.close();
	}
}

export interface Waiting {
	id: string;
	outgoing: Outgoing;
	draft: Draft;
	sendAt: number;
}

export interface OutboxOptions {
	path?: string | null;
	send(entry: Waiting): Promise<void>;
}

function encode(entry: Waiting): string {
	return JSON.stringify({
		...entry,
		draft: {
			...entry.draft,
			attachments: (entry.draft.attachments ?? []).map((file) => ({
				...file,
				content: Buffer.from(file.content).toString("base64"),
			})),
		},
		outgoing: {
			...entry.outgoing,
			raw: Buffer.from(entry.outgoing.raw).toString("base64"),
			copy:
				entry.outgoing.copy &&
				Buffer.from(entry.outgoing.copy).toString("base64"),
		},
	});
}

function decode(value: string): Waiting {
	const entry = JSON.parse(value) as
		Omit<Waiting, "draft" | "outgoing"> &
		{
			outgoing: Omit<Outgoing, "raw" | "copy"> & {raw: string; copy?: string};
			draft: Omit<Draft, "savedAt" | "attachments"> &
				{
					savedAt?: string;
					attachments?: Array<Omit<Attachment, "content"> & {content: string}>;
				};
		};
	return {
		...entry,
		draft: {
			...entry.draft,
			attachments: (entry.draft.attachments ?? []).map((file) => ({
				...file,
				content: new Uint8Array(Buffer.from(file.content, "base64")),
			})),
			savedAt: entry.draft.savedAt ? new Date(entry.draft.savedAt) : undefined,
		},
		outgoing: {
			...entry.outgoing,
			raw: new Uint8Array(Buffer.from(entry.outgoing.raw, "base64")),
			copy: entry.outgoing.copy
				? new Uint8Array(Buffer.from(entry.outgoing.copy, "base64"))
				: undefined,
		},
	};
}

export interface Outbox {
	readonly waiting: Waiting[];
	readonly pending: number;
	add(outgoing: Outgoing, draft: Draft, delay: number): Waiting;
	cancel(id: string): Waiting | null;

	/**
	 * The emails left on disk by an earlier run: ones that were waiting when
	 * it stopped, or that failed to send. They aren't sent; they stay on disk
	 * until `release` says they're dealt with.
	 */
	restore(): Promise<Waiting[]>;
	release(id: string): void;
	sendNow(): void;
	flush(): Promise<void>;
	dispose(): void;
}

export function createOutbox({path, send}: OutboxOptions): Outbox {
	const waiting: Waiting[] = [];
	const timers = new Map<string, ReturnType<typeof setTimeout>>();
	const sending = new Map<string, {entry: Waiting; done: Promise<void>}>();
	const kept: Waiting[] = [];
	let writing = Promise.resolve();

	const save = () => {
		if (!path) {
			return;
		}

		const entries = [
			...waiting,
			...[...sending.values()].map(({entry}) => entry),
			...kept,
		].map((entry) => ({id: entry.id, value: encode(entry)}));
		writing = writing
			.then(() => saveOutbox(path, entries))
			.catch(() => undefined);
	};

	const take = (id: string) => {
		const index = waiting.findIndex((entry) => entry.id === id);
		if (index < 0) {
			return null;
		}

		clearTimeout(timers.get(id));
		timers.delete(id);
		return waiting.splice(index, 1)[0];
	};

	const fire = (id: string) => {
		const entry = take(id);
		if (!entry) {
			return;
		}

		const done = send(entry)
			.catch(() => {
				kept.push(entry);
			})
			.finally(() => {
				sending.delete(id);
				save();
			});
		sending.set(id, {entry, done});
	};

	const sendNow = () => {
		for (const {id} of [...waiting]) {
			fire(id);
		}
	};

	return {
		waiting,
		get pending() {
			return waiting.length + sending.size;
		},
		add(outgoing, draft, delay) {
			const wait = Math.max(0, delay) * 1000;
			const entry = {
				id: randomUUID(),
				outgoing,
				draft,
				sendAt: Date.now() + wait,
			};
			waiting.push(entry);
			save();
			timers.set(entry.id, setTimeout(() => fire(entry.id), wait));
			return entry;
		},
		cancel(id) {
			const entry = take(id);
			if (entry) {
				save();
			}

			return entry;
		},
		async restore() {
			if (!path) {
				return [];
			}

			const known = new Set([
				...waiting.map(({id}) => id),
				...sending.keys(),
				...kept.map(({id}) => id),
			]);
			const found = (await readOutbox(path)).map(decode)
				.filter((entry) => !known.has(entry.id));
			kept.push(...found);
			return found;
		},
		release(id) {
			const index = kept.findIndex((entry) => entry.id === id);
			if (index >= 0) {
				kept.splice(index, 1);
				save();
			}
		},
		sendNow,
		async flush() {
			sendNow();
			await Promise.all([...sending.values()].map(({done}) => done));
			await writing;
		},
		dispose() {
			for (const timer of timers.values()) {
				clearTimeout(timer);
			}

			timers.clear();
		},
	};
}

export interface AccountSettings {
	name: string;
	imap: IMAPConfig;
	smtp: SMTPConfig;
}

export async function verifyAccount(
	account: AccountSettings,
	password: string,
): Promise<void> {
	const {imap, smtp} = account;
	const client = new ImapFlow({
		host: imap.host,
		port: imap.port ?? (imap.secure === false ? 143 : 993),
		secure: imap.secure ?? true,
		auth: {user: imap.user, pass: password},
		logger: false,
		connectionTimeout: 15_000,
		greetingTimeout: 15_000,
	});
	client.on("error", () => undefined);
	try {
		await client.connect();
	} catch (error) {
		client.close();
		throw new Error(explain(error, account.name, imap.host), {cause: error});
	}

	await client.logout().catch(() => client.close());

	const transport = createTransport({
		host: smtp.host,
		port: smtp.port ?? (smtp.secure ? 465 : 587),
		secure: smtp.secure ?? false,
		requireTLS: smtp.requireTLS ?? false,
		auth: {user: smtp.user ?? imap.user, pass: password},
		connectionTimeout: 15_000,
		greetingTimeout: 15_000,
	});
	try {
		await transport.verify();
	} catch (error) {
		throw new Error(explain(error, account.name, smtp.host), {cause: error});
	} finally {
		transport.close();
	}
}

export function explain(
	error: unknown,
	provider: string,
	host: string,
): string {
	const err = error as {
		authenticationFailed?: boolean;
		responseText?: string;
		code?: string;
		message?: string;
	};
	const text = `${err.responseText ?? ""} ${err.message ?? ""}`;
	if (
		err.authenticationFailed ||
		err.code === "EAUTH" ||
		/AUTHENTICATIONFAILED|Invalid credentials|authentication failed|Username and Password not accepted/i
			.test(text)
	) {
		return `${provider} rejected the password. It has to be an app password, not your normal one.`;
	}

	if (err.code === "ENOTFOUND" || err.code === "EAI_AGAIN") {
		return `Couldn't find ${host}. Check your internet connection.`;
	}

	if (
		err.code === "ECONNREFUSED" ||
		err.code === "ETIMEDOUT" ||
		err.code === "ECONNRESET" ||
		/timed? ?out/i.test(text)
	) {
		return `Couldn't connect to ${host}. Check your connection and try again.`;
	}

	return `${host}: ${err.message ?? String(error)}`;
}
