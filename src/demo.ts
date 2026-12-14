import {readFile} from "node:fs/promises";

import hoodiecrow from "hoodiecrow-imap";
import commandAppend from "hoodiecrow-imap/lib/commands/append.js";
import commandCapability from "hoodiecrow-imap/lib/commands/capability.js";
import commandCheck from "hoodiecrow-imap/lib/commands/check.js";
import commandClose from "hoodiecrow-imap/lib/commands/close.js";
import commandCopy from "hoodiecrow-imap/lib/commands/copy.js";
import commandCreate from "hoodiecrow-imap/lib/commands/create.js";
import commandDelete from "hoodiecrow-imap/lib/commands/delete.js";
import commandExamine from "hoodiecrow-imap/lib/commands/examine.js";
import commandExpunge from "hoodiecrow-imap/lib/commands/expunge.js";
import commandFetch from "hoodiecrow-imap/lib/commands/fetch.js";
import commandList from "hoodiecrow-imap/lib/commands/list.js";
import commandLogin from "hoodiecrow-imap/lib/commands/login.js";
import commandLogout from "hoodiecrow-imap/lib/commands/logout.js";
import commandLsub from "hoodiecrow-imap/lib/commands/lsub.js";
import commandNoop from "hoodiecrow-imap/lib/commands/noop.js";
import commandRename from "hoodiecrow-imap/lib/commands/rename.js";
import commandSearch from "hoodiecrow-imap/lib/commands/search.js";
import commandSelect from "hoodiecrow-imap/lib/commands/select.js";
import commandStatus from "hoodiecrow-imap/lib/commands/status.js";
import commandStore from "hoodiecrow-imap/lib/commands/store.js";
import commandSubscribe from "hoodiecrow-imap/lib/commands/subscribe.js";
import commandUidCopy from "hoodiecrow-imap/lib/commands/uid copy.js";
import commandUidFetch from "hoodiecrow-imap/lib/commands/uid fetch.js";
import commandUidSearch from "hoodiecrow-imap/lib/commands/uid search.js";
import commandUidStore from "hoodiecrow-imap/lib/commands/uid store.js";
import commandUnsubscribe from "hoodiecrow-imap/lib/commands/unsubscribe.js";
import pluginEnable from "hoodiecrow-imap/lib/plugins/enable.js";
import pluginId from "hoodiecrow-imap/lib/plugins/id.js";
import pluginIdle from "hoodiecrow-imap/lib/plugins/idle.js";
import pluginMove from "hoodiecrow-imap/lib/plugins/move.js";
import pluginSpecialUse from "hoodiecrow-imap/lib/plugins/special-use.js";
import pluginUidplus from "hoodiecrow-imap/lib/plugins/uidplus.js";
import pluginUnselect from "hoodiecrow-imap/lib/plugins/unselect.js";
import MailComposer from "nodemailer/lib/mail-composer";

import {FILES} from "./fixturefiles.ts";
import {IMAPStore} from "./imap.ts";
import {renderMarkdown} from "./sending.ts";

export async function readFixture(path: string): Promise<Uint8Array> {
	const file = FILES[path];
	if (file === undefined) {
		throw new Error(`No fixture named ${path}.`);
	}

	return readFile(file);
}

export async function readFixtureText(path: string): Promise<string> {
	return new TextDecoder().decode(await readFixture(path));
}

export async function listFixtures(directory: string): Promise<string[]> {
	return Object.keys(FILES)
		.filter((path) => path.startsWith(directory))
		.map((path) => path.slice(directory.length));
}

const COMMANDS: Record<string, unknown> = {
	APPEND: commandAppend,
	CAPABILITY: commandCapability,
	CHECK: commandCheck,
	CLOSE: commandClose,
	COPY: commandCopy,
	CREATE: commandCreate,
	DELETE: commandDelete,
	EXAMINE: commandExamine,
	EXPUNGE: commandExpunge,
	FETCH: commandFetch,
	LIST: commandList,
	LOGIN: commandLogin,
	LOGOUT: commandLogout,
	LSUB: commandLsub,
	NOOP: commandNoop,
	RENAME: commandRename,
	SEARCH: commandSearch,
	SELECT: commandSelect,
	STATUS: commandStatus,
	STORE: commandStore,
	SUBSCRIBE: commandSubscribe,
	"UID COPY": commandUidCopy,
	"UID FETCH": commandUidFetch,
	"UID SEARCH": commandUidSearch,
	"UID STORE": commandUidStore,
	UNSUBSCRIBE: commandUnsubscribe,
};

const PLUGINS = [
	pluginEnable,
	pluginId,
	pluginIdle,
	pluginMove,
	pluginSpecialUse,
	pluginUidplus,
	pluginUnselect,
];

const FOLDERS = {
	Archive: {"special-use": "\\Archive"},
	Drafts: {"special-use": "\\Drafts"},
	Junk: {"special-use": "\\Junk"},
	Sent: {"special-use": "\\Sent"},
	Trash: {"special-use": "\\Trash"},
};

const USER = "ada";
const PASSWORD = "analytical";

interface Server {
	listen(port: number, host: string, done: () => void): void;
	close(done: () => void): void;
	setCommandHandler(name: string, handler: unknown): void;
	appendMessage(
		path: string,
		flags: string[],
		date: Date,
		raw: string,
	): {message: {uid: number}};
	server?: {address(): {port: number}};
	address?(): {port: number};
}

export class FakeIMAPStore extends IMAPStore {
	server: Server;

	constructor(server: Server, port: number) {
		super({
			host: "127.0.0.1",
			port,
			secure: false,
			user: USER,
			password: PASSWORD,
		});
		this.server = server;
	}

	static async start(): Promise<FakeIMAPStore> {
		const server = (hoodiecrow as (options: object) => Server)({
			plugins: PLUGINS,
			users: {[USER]: {password: PASSWORD}},
			storage: {INBOX: {messages: []}, "": {folders: structuredClone(FOLDERS)}},
		});
		for (const [name, handler] of Object.entries(COMMANDS)) {
			server.setCommandHandler(name, handler);
		}

		const append = server.appendMessage.bind(server);
		server.appendMessage = (path, flags, date, raw) =>
			append(path, flags, date, raw);

		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve));
		const {port} = (server.server ?? server).address!();
		return new FakeIMAPStore(server, port);
	}

	saveTo(
		folder: string,
		raw: Uint8Array,
		{seen = true, draft = false}: {seen?: boolean; draft?: boolean} = {},
	): Promise<string> {
		const path = folder === "." ? "INBOX" : folder;
		const flags = [...seen ? ["\\Seen"] : [], ...draft ? ["\\Draft"] : []];
		const text = Buffer.from(raw).toString("binary");
		const head = text.split(/\r?\n\r?\n/, 1)[0];
		const stated = head.match(/^Date:[ \t]*(.+(?:\r?\n[ \t].+)*)/im);
		const date = stated ? new Date(stated[1].replace(/\s+/g, " ")) : null;
		const {message} = this.server.appendMessage(
			path,
			flags,
			date && !isNaN(date.getTime()) ? date : new Date(),
			text,
		);
		return Promise.resolve(JSON.stringify([path, message.uid]));
	}

	override async close(): Promise<void> {
		await super.close();
		await new Promise<void>((resolve) => this.server.close(resolve));
	}
}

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
	// Emails an equal number of hours old are a few seconds apart, in the
	// order they're written, so no two sort as the same moment.
	let order = 0;
	const dated = (hoursAgo: number) =>
		new Date(now - hoursAgo * 3600_000 - order++ * 5_000);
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
			date: dated(message.hoursAgo),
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
				redate(raw, dated(entry.hoursAgo)),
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
