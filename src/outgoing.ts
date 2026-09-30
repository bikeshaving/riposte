import {marked} from "marked";
import MailComposer from "nodemailer/lib/mail-composer";

import type {Message} from "./message.ts";

export interface Draft {
	to: string;
	cc: string;
	subject: string;
	body: string;
	inReplyTo: string;
	references: string;
}

export function emptyDraft(): Draft {
	return {to: "", cc: "", subject: "", body: "", inReplyTo: "", references: ""};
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
	};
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
}

export async function buildMessage(
	draft: Draft,
	from: string,
): Promise<Outgoing> {
	const html = messageHTML(draft.body);
	const node = new MailComposer({
		from,
		to: draft.to,
		cc: draft.cc || undefined,
		subject: draft.subject,
		text: draft.body,
		html,
		inReplyTo: draft.inReplyTo || undefined,
		references: draft.references || undefined,
	}).compile();
	const envelope = node.getEnvelope();
	return {
		raw: await node.build(),
		from: envelope.from || "",
		recipients: envelope.to,
	};
}
