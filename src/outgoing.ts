import {randomUUID} from "node:crypto";

import {marked} from "marked";
import MailComposer from "nodemailer/lib/mail-composer";

import {
	type Answer,
	ANSWER_WORDS,
	type CalendarEvent,
	replyCalendar,
} from "./calendar.ts";
import type {Message} from "./message.ts";

export interface Draft {
	to: string;
	cc: string;
	subject: string;
	body: string;
	inReplyTo: string;
	references: string;
	saved: string;
	savedAt?: Date;
	messageId: string;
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

export function replyDraft(message: Message): Draft {
	const quoted = message.text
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
		subject: message.subject,
		body: message.text.replace(/\r\n/g, "\n").trimEnd(),
		inReplyTo: message.inReplyTo ?? "",
		references: message.references,
		saved,
		messageId: message.messageId,
	};
}

export function replyAllDraft(message: Message, me: string): Draft {
	const draft = replyDraft(message);
	const mine = new Set([addressOf(me)]);
	const seen = new Set<string>();
	const keep = (list: string) => splitAddresses(list).filter((entry) => {
		const address = addressOf(entry);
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

export function forwardDraft(message: Message): Draft {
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
		body: `\n\n${header}\n\n${message.text.trimEnd()}\n`,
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

export function addressOf(entry: string): string {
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

export function renderMarkdown(markdown: string): string {
	return marked.parse(markdown, {async: false}) as string;
}

export interface Outgoing {
	raw: Uint8Array;
	from: string;
	recipients: string[];
	messageId: string;
}

export async function buildMessage(
	draft: Draft,
	from: string,
): Promise<Outgoing> {
	const html = messageHTML(draft.body);
	draft.messageId ||= `<${randomUUID()}@${domainOf(from)}>`;
	const node = new MailComposer({
		from,
		to: draft.to,
		cc: draft.cc || undefined,
		subject: draft.subject,
		text: draft.body,
		html,
		inReplyTo: draft.inReplyTo || undefined,
		references: draft.references || undefined,
		messageId: draft.messageId,
	}).compile();
	const envelope = node.getEnvelope();
	return {
		raw: await node.build(),
		from: envelope.from || "",
		recipients: envelope.to,
		messageId: draft.messageId,
	};
}

function domainOf(from: string): string {
	const match = /@([^\s>]+)>?\s*$/.exec(from);
	return match ? match[1] : "riposte.invalid";
}

export function nameOf(entry: string): string {
	const match = entry.match(/^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/);
	return match ? match[1].trim() : "";
}

export async function buildAnswer(
	event: CalendarEvent,
	answer: Answer,
	from: string,
	now = new Date(),
): Promise<Outgoing> {
	if (!event.organizer) {
		throw new Error("The invitation doesn't say who sent it.");
	}

	const name = nameOf(from);
	const address = addressOf(from);
	const words = ANSWER_WORDS[answer];
	const messageId = `<${randomUUID()}@${domainOf(from)}>`;
	const node = new MailComposer({
		from,
		to: event.organizer.name
			? {name: event.organizer.name, address: event.organizer.address}
			: event.organizer.address,
		subject: `${words.subject}: ${event.summary}`,
		text: `${name || address} said ${words.said}.\n`,
		icalEvent: {
			method: "REPLY",
			content: replyCalendar(event, {name, address}, answer, now),
		},
		messageId,
	}).compile();
	const envelope = node.getEnvelope();
	return {
		raw: await node.build(),
		from: envelope.from || "",
		recipients: envelope.to,
		messageId,
	};
}
