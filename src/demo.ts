import MailComposer from "nodemailer/lib/mail-composer";

import {listFixtures, readFixture, readFixtureText} from "./fixtures.ts";
import {renderMarkdown} from "./outgoing.ts";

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
	folder?: "inbox" | "spam";
	attachments?: string[];
}

interface DemoMail {
	file: string;
	hoursAgo: number;
	seen: boolean;
	folder?: "inbox" | "spam";
}

const ADA = "Ada Lovelace <ada@example.com>";
const ADA_SETS = [
	"correspondence.json",
	"engine.json",
	"threads.json",
	"wild.json",
];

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

const OLD_MAIL = [
	["mime-google-calendar.eml", "2024-04-11T06:19:44Z"],
	["mime-attachments.eml", "2016-10-13T11:39:48Z"],
];

export interface DemoTarget {
	saveTo(
		folder: string,
		raw: Uint8Array,
		options?: {seen?: boolean},
	): Promise<unknown>;
}

export async function writeDemo(
	store: DemoTarget,
	now = Date.now(),
	{ada = false, year}: {ada?: boolean; year?: number} = {},
): Promise<void> {
	const shift = year === undefined ? 0 : year - new Date(now).getFullYear();
	if (shift) {
		const date = new Date(now);
		date.setFullYear(year!);
		now = date.getTime();
	}

	const messages = ada ? await adaMessages() : MESSAGES;
	const senders = new Map(
		messages.filter((m) => m.messageId).map((m) => [m.messageId, m.from]),
	);
	const parents = new Map(
		messages.filter((m) => m.messageId).map((m) => [m.messageId, m.inReplyTo]),
	);
	const answered = new Set(
		messages
			.filter((m) => ada && m.from.includes("ada@example.com"))
			.map((m) => m.inReplyTo),
	);
	const referenceChain = (id: string | undefined): string[] => {
		const chain: string[] = [];
		for (let at = id; at && !chain.includes(at); at = parents.get(at)) {
			chain.unshift(at);
		}

		return chain;
	};
	for (const message of messages) {
		const html = message.fixture
			? await readFixtureText(message.fixture)
			: message.markdown ? renderMarkdown(message.markdown) : undefined;
		const fromAda = ada && message.from.includes("ada@example.com");
		const images = new Set(
			Array.from(html?.matchAll(/src="cid:([^"]+)"/g) ?? [], (m) => m[1]),
		);
		const raw = await new MailComposer({
			from: message.from,
			to: !ada
				? "You <you@example.com>"
				: fromAda ? senders.get(message.inReplyTo) ?? ADA : ADA,
			subject: message.subject,
			date: new Date(now - message.hoursAgo * 3600_000),
			messageId: message.messageId,
			inReplyTo: message.inReplyTo,
			references: referenceChain(message.inReplyTo),
			text: message.markdown ?? message.text,
			html,
			attachments: await Promise.all([
				...(message.attachments ?? []).map(async (filename) => ({
					filename,
					content: Buffer.from(
						await readFixture(`demo/attachments/${filename}`),
					),
				})),
				...Array.from(images, async (filename) => ({
					filename,
					cid: filename,
					contentDisposition: "inline" as const,
					content: Buffer.from(await readFixture(`demo/images/${filename}`)),
				})),
			]),
		}).compile().build();
		const folder = message.folder === "spam" ? "Junk" : fromAda ? "Sent" : ".";
		await store.saveTo(folder, raw, {
			seen: message.seen || fromAda || answered.has(message.messageId),
		});
	}

	if (ada) {
		const mail =
			JSON.parse(await readFixtureText("demo/mail.json")) as DemoMail[];
		for (const entry of mail) {
			const raw = await readFixture(`mail/${entry.file}`);
			await store.saveTo(
				entry.folder === "spam" ? "Junk" : ".",
				redate(raw, new Date(now - entry.hoursAgo * 3600_000)),
				{seen: entry.seen},
			);
		}
	}

	if (!ada) {
		// The plain demo, which the tests use, has an invitation and an email
		// with attachments too.
		for (const [file, day] of OLD_MAIL) {
			const raw = await readFixture(`mail/${file}`);
			await store.saveTo(".", redate(raw, new Date(day)));
		}
	}

	for (const name of (await listFixtures("eml/")).sort()) {
		if (name.endsWith(".eml")) {
			const raw = await readFixture(`eml/${name}`);
			await store.saveTo(".", shift ? shiftDate(raw, shift) : raw);
		}
	}
}

function redate(raw: Uint8Array, date: Date): Uint8Array {
	const text = Buffer.from(raw)
		.toString("latin1")
		.replace(
			/^Date:[^\n]*?(\r?\n)/m,
			`Date: ${date.toUTCString().replace("GMT", "+0000")}$1`,
		);
	return Buffer.from(text, "latin1");
}

function shiftDate(raw: Uint8Array, years: number): Uint8Array {
	const text = Buffer.from(raw)
		.toString("latin1")
		.replace(
			/^(Date:[^\n]*?\b)(\d{4})\b/m,
			(_, head: string, year: string) => head + (Number(year) + years),
		);
	return Buffer.from(text, "latin1");
}

async function adaMessages(): Promise<DemoMessage[]> {
	const sets = await Promise.all(
		ADA_SETS.map(async (name) =>
			JSON.parse(await readFixtureText(`demo/${name}`)) as DemoMessage[],
		),
	);
	const classics = MESSAGES.filter((message) =>
		message.fixture && !message.fixture.startsWith("postmark-"));
	return [...sets.flat(), ...classics];
}
