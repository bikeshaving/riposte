import PostalMime, {type Address, type Attachment as Part} from "postal-mime";

import type {Attachment} from "./attachments.ts";

export interface Message {
	from: string;
	to: string;
	cc: string;
	subject: string;
	date: string;
	html: string;
	text: string;
	replyTo: string;
	messageId: string;
	references: string;
	inReplyTo?: string;
	attachments?: Attachment[];
	calendar?: string;
}

export interface ReadOptions {
	charset?: string;
}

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
	return {
		from: formatAddresses(email.from ? [email.from] : []),
		to: formatAddresses(email.to ?? []),
		cc: formatAddresses(email.cc ?? []),
		subject: email.subject ?? "",
		date: email.date ?? "",
		html: email.html ?? textToHTML(email.text ?? ""),
		text: email.text ?? "",
		replyTo: formatAddresses(email.replyTo ?? []),
		messageId: email.messageId ?? "",
		references: email.references ?? "",
		inReplyTo: email.inReplyTo ?? "",
		attachments: email.attachments.filter(isShown).map(toAttachment),
		calendar: calendarOf(email.attachments),
	};
}

function isShown(part: Part): boolean {
	if (part.related) {
		return false;
	}

	return !!part.filename ||
		part.disposition === "attachment" ||
		!part.mimeType.startsWith("text/");
}

function toAttachment(part: Part): Attachment {
	const content = typeof part.content === "string"
		? new TextEncoder().encode(part.content)
		: new Uint8Array(part.content);
	return {
		filename: part.filename ?? "",
		mimeType: part.mimeType,
		size: content.byteLength,
		content,
	};
}

function calendarOf(attachments: Part[]): string | undefined {
	const parts = attachments.filter((attachment) =>
		attachment.mimeType === "text/calendar" ||
		attachment.mimeType === "application/ics",
	);
	const part = parts.find((attachment) => attachment.method) ?? parts[0];
	if (!part) {
		return undefined;
	}

	const content = part.content;
	return typeof content === "string"
		? content
		: new TextDecoder().decode(content);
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

export function textToHTML(text: string): string {
	return `<pre style="white-space: pre-wrap">${escapeHTML(text)}</pre>`;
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
