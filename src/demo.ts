import {readdir, readFile} from "node:fs/promises";

import MailComposer from "nodemailer/lib/mail-composer";

import type {LocalStore} from "./mailbox.ts";
import {renderMarkdown} from "./outgoing.ts";

const FIXTURES = new URL("../fixtures/", import.meta.url);

interface DemoMessage {
	from: string;
	subject: string;
	hoursAgo: number;
	seen: boolean;
	fixture?: string;
	markdown?: string;
	text?: string;
	messageId?: string;
	inReplyTo?: string;
}

const MESSAGES: DemoMessage[] = [
	{
		from: "Ada Lovelace <ada@example.com>",
		subject: "Notes on the Analytical Engine",
		hoursAgo: 1,
		seen: false,
		messageId: "<engine-1@example.com>",
		markdown: `Hi,

I finished the **notes** on the engine. A few highlights:

1. It can act on things other than numbers.
2. The *operations* and the *data* are kept apart.
3. Loops are possible, through the cards.

> The Analytical Engine weaves algebraic patterns just as the
> Jacquard loom weaves flowers and leaves.

Try replying with \`r\`. Your reply is written in Markdown, too.

Ada
`,
	},
	{
		from: "Postmark Receipts <receipts@example.com>",
		subject: "Your receipt from Product Name",
		hoursAgo: 5,
		seen: false,
		fixture: "postmark-receipt.html",
	},
	{
		from: "Lee Munroe <lee@example.com>",
		subject: "A simple call to action",
		hoursAgo: 20,
		seen: false,
		fixture: "munroe-responsive.html",
	},
	{
		from: "Grace Hopper <grace@example.com>",
		subject: "Re: Notes on the Analytical Engine",
		hoursAgo: 30,
		seen: true,
		inReplyTo: "<engine-1@example.com>",
		text: `Ada,

Lovely notes. I found a bug in the third one: a moth, in the relay.

Grace
`,
	},
	{
		from: "Postmark Billing <billing@example.com>",
		subject: "Invoice Invoice Id",
		hoursAgo: 60,
		seen: true,
		fixture: "postmark-invoice.html",
	},
	{
		from: "Cerberus <hello@example.com>",
		subject: "The Cerberus newsletter",
		hoursAgo: 100,
		seen: true,
		fixture: "cerberus-hybrid.html",
	},
	{
		from: "Postmark <welcome@example.com>",
		subject: "Welcome to Product Name, Name!",
		hoursAgo: 400,
		seen: true,
		fixture: "postmark-welcome.html",
	},
];

export async function writeDemo(
	store: LocalStore,
	now = Date.now(),
): Promise<void> {
	for (const message of MESSAGES) {
		const html = message.fixture
			? await readFile(new URL(message.fixture, FIXTURES), "utf8")
			: message.markdown ? renderMarkdown(message.markdown) : undefined;
		const raw = await new MailComposer({
			from: message.from,
			to: "You <you@example.com>",
			subject: message.subject,
			date: new Date(now - message.hoursAgo * 3600_000),
			messageId: message.messageId,
			inReplyTo: message.inReplyTo,
			text: message.markdown ?? message.text,
			html,
		}).compile().build();
		await store.saveTo(".", raw, {seen: message.seen});
	}

	const eml = new URL("eml/", FIXTURES);
	for (const name of (await readdir(eml)).sort()) {
		if (name.endsWith(".eml")) {
			await store.saveTo(".", await readFile(new URL(name, eml)));
		}
	}
}
