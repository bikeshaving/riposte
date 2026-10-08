import MailComposer from "nodemailer/lib/mail-composer";

import {writeCalendar} from "./calendar.ts";
import {listFixtures, readFixture, readFixtureText} from "./fixtures.ts";
import type {LocalStore} from "./mailbox.ts";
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
	event?: DemoEvent;
}

interface DemoEvent {
	method?: string;
	organizer?: string;
	days?: number;
	weekday?: number;
	weeks?: number;
	time: string;
	hours: number;
	location?: string;
	attendees?: string[];
}

const ADA = "Ada Lovelace <ada@lace.love>";
const ADA_SETS = [
	"correspondence.json",
	"engine.json",
	"threads.json",
	"invitations.json",
	"wild.json",
	"international.json",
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

export async function writeDemo(
	store: LocalStore,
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
			.filter((m) => ada && m.from.includes("ada@lace.love"))
			.map((m) => m.inReplyTo),
	);
	const referencesOf = (id: string | undefined): string[] => {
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
		const fromAda = ada && message.from.includes("ada@lace.love");
		const raw = await new MailComposer({
			from: message.from,
			to: !ada
				? "You <you@example.com>"
				: fromAda ? senders.get(message.inReplyTo) ?? ADA : ADA,
			subject: message.subject,
			date: new Date(now - message.hoursAgo * 3600_000),
			messageId: message.messageId,
			inReplyTo: message.inReplyTo,
			references: referencesOf(message.inReplyTo),
			text: message.markdown ?? message.text,
			html,
			attachments: await Promise.all(
				(message.attachments ?? []).map(async (filename) => ({
					filename,
					content: Buffer.from(
						await readFixture(`demo/attachments/${filename}`),
					),
				})),
			),
			icalEvent:
				message.event &&
				{
					method: message.event.method ?? "REQUEST",
					content: eventOf(message, message.event, now),
				},
		}).compile().build();
		const folder = message.folder === "spam" ? "Junk" : fromAda ? "Sent" : ".";
		await store.saveTo(folder, raw, {
			seen: message.seen || fromAda || answered.has(message.messageId),
		});
	}

	for (const name of (await listFixtures("eml/")).sort()) {
		if (name.endsWith(".eml")) {
			const raw = await readFixture(`eml/${name}`);
			await store.saveTo(".", shift ? shiftDate(raw, shift) : raw);
		}
	}
}

function eventOf(message: DemoMessage, event: DemoEvent, now: number): string {
	const start = new Date(now);
	const [hour, minute] = event.time.split(":").map(Number);
	const ahead = event.weekday === undefined
		? event.days ?? 0
		: (event.weekday - start.getDay() + 7) % 7 || 7;
	start.setDate(start.getDate() + ahead + 7 * (event.weeks ?? 0));
	start.setHours(hour, minute, 0, 0);
	const person = (entry: string) => {
		const match = entry.match(/^(.*?)\s*<([^>]+)>(?:\s+([A-Z-]+))?$/);
		return match
			? {name: match[1], address: match[2], status: match[3]}
			: {name: "", address: entry};
	};
	return writeCalendar({
		uid: message.messageId?.replace(/[<>]/g, "") ?? message.subject,
		method: event.method ?? "REQUEST",
		summary: message.subject.replace(/^(Invitation|Canceled|Accepted): /, ""),
		start,
		end: new Date(start.getTime() + event.hours * 3600_000),
		location: event.location,
		organizer: person(event.organizer ?? message.from),
		attendees: (event.attendees ?? []).map(person),
		floating: true,
	}, new Date(now - message.hoursAgo * 3600_000));
}

function shiftDate(raw: Uint8Array, years: number): Uint8Array {
	const text = Buffer.from(raw)
		.toString("latin1")
		.replace(
			/^(Date:[^\n]*?\b)(\d{4})\b/m,
			(_, head: string, year: string) => head + (Number(year) + years),
		)
		.replace(
			/^((?:DTSTART|DTEND|DTSTAMP|RECURRENCE-ID)[^:\n]*:)(\d{4})/gm,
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
	const classics = MESSAGES.filter((message) => message.fixture);
	return [...sets.flat(), ...classics];
}
