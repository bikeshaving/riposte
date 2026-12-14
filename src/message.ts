import type {TermDOM} from "@b9g/termdom";
import PostalMime, {type Address, type Attachment as Part} from "postal-mime";

import type {Attachment} from "./attachments.ts";
import {renderMarkdown} from "./sending.ts";
import type {Header} from "./trust.ts";

export interface InlinePart {
	contentId: string;
	mimeType: string;
	content: Uint8Array<ArrayBuffer>;
}

export interface Message {
	from: string;
	to: string;
	cc: string;
	bcc?: string;
	subject: string;
	date: string;
	html: string;
	text: string;
	replyTo: string;
	messageId: string;
	references: string;
	inReplyTo?: string;
	inline?: InlinePart[];
	headers?: Header[];
	source?: Uint8Array;
	attachments?: Attachment[];
}

export interface ReadOptions {
	charset?: string;
}

const ENCRYPTED =
	"This email is encrypted with PGP. Riposte can't open encrypted email yet.";

export async function readMessage(
	input: Uint8Array,
	options: ReadOptions = {},
): Promise<Message> {
	if (isBareHTML(input)) {
		return {
			from: "",
			to: "",
			cc: "",
			subject: "",
			date: "",
			html: decode(input, options.charset ?? sniffCharset(input)),
			text: "",
			replyTo: "",
			messageId: "",
			references: "",
		};
	}

	const email = await PostalMime.parse(input);
	const encrypted =
		!email.html && !email.text && email.attachments.some((part) =>
			part.mimeType === "application/pgp-encrypted");
	return {
		from: formatAddresses(email.from ? [email.from] : []),
		to: formatAddresses(email.to ?? []),
		cc: formatAddresses(email.cc ?? []),
		bcc: formatAddresses(email.bcc ?? []) || undefined,
		subject: email.subject ?? "",
		date: email.date ?? "",
		html: encrypted
			? htmlFromText(ENCRYPTED)
			: email.html ?? htmlFromText(email.text ?? ""),
		text: email.text ?? "",
		replyTo: formatAddresses(email.replyTo ?? []),
		messageId: email.messageId ?? "",
		references: email.references ?? "",
		inReplyTo: email.inReplyTo ?? "",
		inline: email
			.attachments.filter((part) => part.contentId)
			.map(inlineFromPart),
		headers: email.headers.map(({key, value}) => ({key, value})),
		source: input,
		attachments: email.attachments.filter(isShown).map(attachmentFromPart),
	};
}

function bytesFromPart(part: Part): Uint8Array<ArrayBuffer> {
	return typeof part.content === "string"
		? new TextEncoder().encode(part.content)
		: new Uint8Array(part.content);
}

function inlineFromPart(part: Part): InlinePart {
	return {
		contentId: part.contentId!.replace(/^<|>$/g, ""),
		mimeType: part.mimeType,
		content: bytesFromPart(part),
	};
}

function isShown(part: Part): boolean {
	if (part.related || part.mimeType === "application/pgp-encrypted") {
		return false;
	}

	return !!part.filename ||
		part.disposition === "attachment" ||
		!part.mimeType.startsWith("text/");
}

function attachmentFromPart(part: Part): Attachment {
	const content = bytesFromPart(part);
	return {
		filename: part.filename ?? "",
		mimeType: part.mimeType,
		size: content.byteLength,
		content,
	};
}

function isBareHTML(input: Uint8Array): boolean {
	const head = new TextDecoder("latin1").decode(input.subarray(0, 512));
	return head
		.replace(/^(\xEF\xBB\xBF|\xFE\xFF|\xFF\xFE)/, "")
		.trimStart()
		.startsWith("<");
}

function sniffCharset(input: Uint8Array): string {
	const head = new TextDecoder("latin1").decode(input.subarray(0, 1024));
	const match = head.match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i);
	return match ? match[1] : "utf-8";
}

function decode(input: Uint8Array, charset: string): string {
	try {
		return new TextDecoder(charset).decode(input);
	} catch (error) {
		if (!(error instanceof RangeError)) {
			throw error;
		}

		return new TextDecoder("utf-8").decode(input);
	}
}

function quoteDepth(line: string): number {
	return (line.match(/^(?:> ?)+/)?.[0] ?? "").replace(/[^>]/g, "").length;
}

function keepQuoteDepths(text: string): string {
	const out: string[] = [];
	let depth = 0;
	for (const line of text.split(/\r?\n/)) {
		const next = line.trim() ? quoteDepth(line) : depth;
		if (next < depth) {
			out.push(">".repeat(next));
		}

		out.push(line);
		depth = line.trim() ? next : 0;
	}

	return out.join("\n");
}

const TEXT_ONLY = '<body class="riposte-markdown">';

export function isTextOnly(message: Message): boolean {
	return !message.html || message.html.startsWith(TEXT_ONLY);
}

export function htmlFromText(text: string): string {
	return `${TEXT_ONLY}<div style="max-width: 80ch; margin-inline: auto; overflow-wrap: anywhere">${
		renderMarkdown(keepQuoteDepths(text), {breaks: true, textOnly: true})
	}</div></body>`;
}

export function escapeHTML(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function formatAddresses(addresses: Address[]): string {
	return addresses
		.flatMap((address) =>
			"group" in address && address.group ? address.group : [address],
		)
		.map((address) => {
			const {name, address: email} = address as {
				name: string;
				address?: string;
			};
			if (name && email) {
				return `${name} <${email}>`;
			}

			return name || email || "";
		})
		.filter(Boolean)
		.join(", ");
}

/**
 * What a cell counts for in an email's CSS pixels. Email is laid out for
 * about 16 px text, where a character is about 8 px wide, so a 600 px column
 * holds 75 characters whatever font size the terminal is set to. The
 * terminal's own cell size would make a column narrower as the font grows.
 */
export const MAIL_CELL = {width: 8, height: 16};

export const MAIL_POLICY =
	"default-src 'none'; img-src cid: data: http: https:";

export interface MailLoads {
	parts: InlinePart[];
	remote: boolean;
	onblocked?(url: string): unknown;
	onloaded?(url: string): unknown;
}

export function findPart(
	parts: InlinePart[],
	url: string,
): InlinePart | undefined {
	let id = url.slice("cid:".length);
	try {
		id = decodeURIComponent(id);
	} catch (error) {
		if (!(error instanceof URIError)) {
			throw error;
		}
	}

	return parts.find((part) => part.contentId === id) ??
		parts.find((part) => part.contentId.toLowerCase() === id.toLowerCase());
}

export function serveMail(term: TermDOM, current: () => MailLoads): void {
	term.addEventListener("fetch", (event) => {
		const {url} = event.request;
		const loads = current();
		if (/^cid:/i.test(url)) {
			const part = findPart(loads.parts, url);
			event.respondWith(
				part
					? new Response(part.content, {
						headers: {"content-type": part.mimeType},
					})
					: Response.error(),
			);
		} else if (!loads.remote) {
			loads.onblocked?.(url);
			event.respondWith(Response.error());
		} else {
			loads.onloaded?.(url);
		}
	});
}

const PARTS = new Intl.DateTimeFormat("en-US", {
	weekday: "short",
	month: "short",
	day: "numeric",
	year: "numeric",
	hour: "numeric",
	minute: "2-digit",
});

/**
 * "Thu, Dec 14, 2026 at 12:10 PM" in local time, without the weekday or year
 * when asked. Put together from parts, since Bun and Node join a date and a
 * time differently.
 */
export function formatDateTime(
	date: Date,
	{weekday = true, year = true}: {weekday?: boolean; year?: boolean} = {},
): string {
	const part = Object.fromEntries(
		PARTS.formatToParts(date).map(({type, value}) => [type, value]),
	);
	const day = `${part.month} ${part.day}${year ? `, ${part.year}` : ""}`;
	return `${weekday ? `${part.weekday}, ` : ""}${day} at ${part.hour}:${part.minute} ${part.dayPeriod}`;
}
