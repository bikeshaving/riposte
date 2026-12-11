import {randomUUID} from "node:crypto";

import {Marked, type Tokens} from "marked";
import MailComposer from "nodemailer/lib/mail-composer";

import type {Attachment} from "./attachments.ts";
import type {Message} from "./message.ts";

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
	const when = Number.isNaN(date.getTime()) ? "" : `On ${date.toUTCString()}, `;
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

export function messageHTML(markdown: string): string {
	return (
		"<!DOCTYPE html><html><body>" +
		'<div style="overflow-wrap: anywhere; word-break: break-word">' +
		renderMarkdown(markdown) +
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
): Promise<Outgoing> {
	const from = draft.from || account;
	const html = messageHTML(draft.body);
	draft.messageId ||= newMessageId(from);
	const bcc = draft.bcc?.trim() || undefined;
	const date = new Date();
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
