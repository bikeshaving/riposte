import {mkdtemp, rm} from "node:fs/promises";
import {createServer, type IncomingMessage} from "node:http";
import type {AddressInfo} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import MailComposer from "nodemailer/lib/mail-composer";

import type {Config} from "../src/config.ts";
import {FakeIMAPStore} from "../src/demo.ts";
import type {Message} from "../src/message.ts";
import {
	addAddressBook,
	addressBooks,
	cardDAV,
	contactServer,
	formatContact,
	isAutomated,
	listIdentities,
	matchContacts,
	mergeEntries,
	parseVCards,
	pickIdentity,
	rankContacts,
	readAddressBook,
	readCardDAV,
} from "../src/people.ts";
import {openApp} from "../src/start.tsx";
import type {Sighting} from "../src/store.ts";
import {CELL, click, FakeTerminal, type} from "./terminal.ts";

const now = new Date("2026-10-08T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400_000);
const seen = (
	name: string,
	address: string,
	days: number,
	sent = false,
): Sighting => ({name, address, date: daysAgo(days), sent});

test("people you write to rank above people who only write to you", () => {
	const contacts = rankContacts(
		[
			seen("Charles Babbage", "babbage@example.com", 3),
			seen("Charles Babbage", "babbage@example.com", 5),
			seen("Charles Dickens", "dickens@example.com", 10, true),
			seen("", "ada@example.com", 1, true),
		],
		["ada@example.com"],
		now,
	);
	expect(contacts.map((contact) => contact.address))
		.toEqual(["dickens@example.com", "babbage@example.com"]);
});

test("recent mail counts for more than old mail", () => {
	const contacts = rankContacts(
		[
			seen("Old Friend", "old@example.com", 700, true),
			seen("Old Friend", "old@example.com", 710, true),
			seen("New Friend", "new@example.com", 2, true),
		],
		[],
		now,
	);
	expect(contacts[0].address).toBe("new@example.com");
});

test("automated senders are left out unless you wrote to them", () => {
	expect(isAutomated("noreply@example.com")).toBe(true);
	expect(isAutomated("no-reply@toast.example")).toBe(true);
	expect(isAutomated("receipts@shop.example")).toBe(true);
	expect(isAutomated("bounce-1234@mail.example")).toBe(true);
	expect(isAutomated("no.reply.alerts@bank.example")).toBe(true);
	expect(isAutomated("delivery@email.post.example")).toBe(true);
	expect(isAutomated("mary@example.com")).toBe(false);
	expect(isAutomated("mary@emailclub.example")).toBe(false);
	const contacts = rankContacts(
		[
			seen("Shop", "receipts@shop.example", 1),
			seen("Help", "support@shop.example", 1, true),
		],
		[],
		now,
	);
	expect(contacts.map((contact) => contact.address))
		.toEqual(["support@shop.example"]);
});

test("the newest name wins, and addresses never stand in for names", () => {
	const [contact] = rankContacts(
		[
			seen("Lovelace, Ada", "ada@example.com", 10),
			seen("Ada Lovelace", "ada@example.com", 2),
			seen("ada@example.com", "ada@example.com", 1),
		],
		[],
		now,
	);
	expect(contact.name).toBe("Ada Lovelace");
	expect(formatContact(contact)).toBe("Ada Lovelace <ada@example.com>");
	expect(formatContact({...contact, name: "Lovelace, Ada"}))
		.toBe('"Lovelace, Ada" <ada@example.com>');
});

test("matching looks at the start of each word of the name and address", () => {
	const contacts = rankContacts(
		[
			seen("Charles Babbage", "babbage@example.com", 1, true),
			seen("Mary Somerville", "mary.somerville@example.com", 2, true),
			seen("Augustus De Morgan", "demorgan@example.com", 3, true),
		],
		[],
		now,
	);
	const names = (query: string, skip: string[] = []) =>
		matchContacts(contacts, query, {skip}).map((contact) => contact.name);
	expect(names("bab")).toEqual(["Charles Babbage"]);
	expect(names("som")).toEqual(["Mary Somerville"]);
	expect(names("de mo")).toEqual(["Augustus De Morgan"]);
	expect(names("mor")).toEqual(["Augustus De Morgan"]);
	expect(names("arles")).toEqual([]);
	expect(names("c", ["babbage@example.com"])).toEqual([]);
});

test("typing in To suggests people from the mail, and Tab picks one", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-contacts-"));
	const store = await FakeIMAPStore.start();
	const mail = async (fields: Record<string, string>) =>
		new MailComposer({text: "Hello.", ...fields}).compile().build();
	await store.saveTo(
		".",
		await mail({
			from: "Charles Babbage <babbage@example.com>",
			to: "Ada Lovelace <ada@example.com>",
			subject: "Cards",
			date: daysAgo(1).toUTCString(),
		}),
	);
	await store.saveTo(
		"Sent",
		await mail({
			from: "Ada Lovelace <ada@example.com>",
			to: "Charles Wheatstone <wheatstone@example.com>",
			cc: "Mary Somerville <mary@example.com>",
			subject: "Concertina",
			date: daysAgo(2).toUTCString(),
		}),
	);
	const config: Config = {
		from: "Ada Lovelace <ada@example.com>",
		smtp: null,
		imap: null,
		statePath: join(root, "riposte.db"),
	};
	const terminal = new FakeTerminal({cols: 100, rows: 30});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 300 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	const picks = () => [...document.querySelectorAll(".suggest .pick .name")]
		.map((el: any) => el.textContent);
	const to = () => document.querySelector('.recipients[data-name="to"]');
	const chips = () => [...to().querySelectorAll(".chip")]
		.map((el: any) => el.textContent.trim());
	await until(() => document.querySelector(".row"));
	await press("c");
	await until(() => document.querySelector(".compose"));
	await press("ch");
	await until(() => picks().length === 2);
	expect(picks()).toEqual(["Charles Wheatstone", "Charles Babbage"]);
	await press("\x0e");
	expect(document.querySelector(".suggest .pick.selected .name").textContent)
		.toBe("Charles Babbage");
	await press("\t");
	expect(to().parentElement.value).toBe(
		"Charles Babbage <babbage@example.com>, \n",
	);
	expect(chips()).toEqual(["Charles Babbage babbage@example.com"]);
	expect(picks()).toEqual([]);
	await press("ma");
	await until(() => picks().length === 1);
	await press("\x1b");
	expect(picks()).toEqual([]);
	expect(document.querySelector(".compose")).not.toBe(null);
	await press("\t");
	expect(to().parentElement.value).toBe(
		"Charles Babbage <babbage@example.com>, ma, \n",
	);
	expect(chips()).toEqual(["Charles Babbage babbage@example.com", "ma"]);
	expect(to().querySelector(".chip.bad").textContent).toBe(" ma ");
	expect(document.activeElement.dataset.name).toBe("cc");
	await press("Ada <ada@example.com>");
	await press("\r");
	const cc = () => document.querySelector('.recipients[data-name="cc"]');
	expect(cc().parentElement.value).toBe("Ada <ada@example.com>, \n");
	expect(cc().querySelector(".chip").textContent).toBe(" Ada ada@example.com ");
	await press("\x7f");
	expect(cc().querySelector(".chip.picked")).not.toBe(null);
	expect(cc().parentElement.value).toBe("Ada <ada@example.com>, \n");
	await press("\r");
	expect(cc().parentElement.value).toBe("Ada <ada@example.com>\n");
	expect(cc().querySelector(".chip")).toBe(null);
	await press("\x7f".repeat(12) + "lovelace.org>,");
	expect(cc().parentElement.value).toBe("Ada <ada@lovelace.org>, \n");
	await press("\x7f\x7f");
	expect(cc().parentElement.value).toBe("\n");
	await press("\x1b[Z");
	await press("\x7f\x7f");
	expect(chips()).toEqual(["Charles Babbage babbage@example.com"]);
	await press("ada@example.com,");
	await press("mary@example.com");
	expect(chips()).toEqual([
		"Charles Babbage babbage@example.com",
		"ada@example.com",
	]);
	await click(terminal, session.term, to().querySelector(".chip"));
	expect(to().parentElement.value).toBe(
		"ada@example.com, mary@example.com, Charles Babbage <babbage@example.com>\n",
	);
	await press("\t");
	expect(chips()).toEqual([
		"ada@example.com",
		"mary@example.com",
		"Charles Babbage babbage@example.com",
	]);
	await press("\x1b[Z");
	terminal.send("\x1b[200~\nwheatstone@example.com\n\x1b[201~");
	await until(() => chips().length === 4);
	expect(chips()).toEqual([
		"ada@example.com",
		"mary@example.com",
		"Charles Babbage babbage@example.com",
		"wheatstone@example.com",
	]);
	const bcc = () => document.querySelector('.recipients[data-name="bcc"]');
	expect(bcc()).toBe(null);
	await press("\x02");
	await until(() => document.activeElement === bcc());
	await press("mary@example.com,");
	expect(bcc().parentElement.value).toBe("mary@example.com, \n");
	expect(bcc().closest(".field").querySelector("label").textContent).toBe(
		"Bcc:",
	);
	terminal.send("\x1b");
	await until(() => !document.querySelector(".compose"));
	terminal.send("\x11");
	await session.closed;
});

test("vCards: folded lines, groups, types, escapes, several emails", () => {
	const text = [
		"BEGIN:VCARD",
		"VERSION:3.0",
		"N:Lovelace;Ada;;;",
		"FN:Ada The Countess",
		"  Lovelace\\, Jr\\; esq",
		"item1.EMAIL;type=INTERNET;type=pref:ada@example.com",
		"item1.X-ABLabel:work",
		"EMAIL;TYPE=HOME:mailto:ada@home.example",
		"EMAIL;TYPE=INTERNET:ada",
		" @fold.example",
		"END:VCARD",
		"BEGIN:VCARD",
		"N:Babbage;Charles;;;",
		"EMAIL:babbage@example.com",
		"END:VCARD",
		"BEGIN:VCARD",
		"FN:No Email",
		"END:VCARD",
		"",
	].join("\r\n");
	expect(parseVCards(text)).toEqual([
		{name: "Ada The Countess Lovelace, Jr; esq", address: "ada@example.com"},
		{name: "Ada The Countess Lovelace, Jr; esq", address: "ada@home.example"},
		{name: "Ada The Countess Lovelace, Jr; esq", address: "ada@fold.example"},
		{name: "Charles Babbage", address: "babbage@example.com"},
	]);
});

const multistatus = (body: string) =>
	`<?xml version="1.0"?><multistatus xmlns="DAV:">${body}</multistatus>`;

async function dav(
	handler: (
		method: string,
		url: string,
		body: string,
		req: IncomingMessage,
	) => string | number,
): Promise<{base: string; seen: string[]; close: () => void}> {
	const seen: string[] = [];
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => body += chunk);
		req.on("end", () => {
			seen.push(`${req.method} ${req.url} ${req.headers.depth}`);
			const result = handler(req.method!, req.url!, body, req);
			if (typeof result === "number") {
				res.writeHead(result).end();
			} else {
				res.writeHead(207, {"content-type": "application/xml"}).end(result);
			}
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const {port} = server.address() as AddressInfo;
	return {base: `http://127.0.0.1:${port}`, seen, close: () => server.close()};
}

const card = (name: string, address: string) =>
	`BEGIN:VCARD&#13;\nVERSION:3.0&#13;\nFN:${name}&#13;\nEMAIL:${address}&#13;\nEND:VCARD`;

function icloudLike(req: string, url: string, body: string): string | number {
	if (req === "PROPFIND" && url === "/") {
		return multistatus(
			"<response><href>/</href><propstat><prop><current-user-principal>" +
				"<href>/123/principal/</href></current-user-principal></prop>" +
				"</propstat></response>",
		);
	}

	if (req === "PROPFIND" && url === "/123/principal/") {
		return multistatus(
			"<response><href>/123/principal/</href><propstat><prop>" +
				`<card:addressbook-home-set xmlns:card="urn:ietf:params:xml:ns:carddav">` +
				"<href>/123/carddavhome/</href></card:addressbook-home-set></prop>" +
				"</propstat></response>",
		);
	}

	if (req === "PROPFIND" && url === "/123/carddavhome/") {
		return multistatus(
			"<response><href>/123/carddavhome/</href><propstat><prop>" +
				"<resourcetype><collection/></resourcetype></prop></propstat>" +
				"</response><response><href>/123/carddavhome/card/</href>" +
				"<propstat><prop><resourcetype><collection/>" +
				`<card:addressbook xmlns:card="urn:ietf:params:xml:ns:carddav"/>` +
				"</resourcetype></prop></propstat></response>",
		);
	}

	if (req === "REPORT" && url === "/123/carddavhome/card/") {
		expect(body).toContain("addressbook-query");
		expect(body).toContain('<c:prop-filter name="EMAIL"/>');
		return multistatus(
			"<response><href>/123/carddavhome/card/a.vcf</href><propstat><prop>" +
				`<card:address-data xmlns:card="urn:ietf:params:xml:ns:carddav">` +
				`${card("Ada &amp; Co", "ada@example.com")}</card:address-data>` +
				"</prop></propstat></response><response><propstat><prop>" +
				`<card:address-data xmlns:card="urn:ietf:params:xml:ns:carddav">` +
				`${card("Charles Babbage", "babbage@example.com")}` +
				"</card:address-data></prop></propstat></response>",
		);
	}

	return 404;
}

test("CardDAV finds the address books and reads their cards", async () => {
	const server = await dav((method, url, body, req) => {
		expect(req.headers.authorization)
			.toBe("Basic " + Buffer.from("ada@icloud.com:secret").toString("base64"));
		return icloudLike(method, url, body);
	});
	try {
		const client = cardDAV("ada@icloud.com", "secret", server.base);
		expect(await addressBooks(client))
			.toEqual([`${server.base}/123/carddavhome/card/`]);
		expect(await readCardDAV(client)).toEqual([
			{name: "Ada & Co", address: "ada@example.com"},
			{name: "Charles Babbage", address: "babbage@example.com"},
		]);
		expect(server.seen.slice(0, 3)).toEqual([
			"PROPFIND / 0",
			"PROPFIND /123/principal/ 0",
			"PROPFIND /123/carddavhome/ 1",
		]);
	} finally {
		server.close();
	}
});

const base: Config = {
	from: "Ada <ada@icloud.com>",
	smtp: null,
	imap: {
		host: "imap.mail.me.com",
		user: "ada@icloud.com",
		passwordCommand: "echo secret",
	},
};

test("iCloud and Gmail accounts read their own contacts", () => {
	expect(contactServer(base)).toEqual({
		url: "https://contacts.icloud.com",
		user: "ada@icloud.com",
		passwordCommand: "echo secret",
	});
	const gmail = {...base, imap: {...base.imap!, host: "imap.gmail.com"}};
	expect(contactServer(gmail)!.url).toBe(
		"https://www.googleapis.com/.well-known/carddav",
	);
	const other = {...base, imap: {...base.imap!, host: "imap.example.com"}};
	expect(contactServer(other)).toBe(null);
});

test("the account's CardDAV server is read, and failures give nothing", async () => {
	const server = await dav(icloudLike);
	const at = (url: string) => ({
		url,
		user: "ada@icloud.com",
		passwordCommand: "echo secret",
	});
	try {
		expect((await readAddressBook(base, at(server.base))).length).toBe(2);
		expect(await readAddressBook(base, null)).toEqual([]);
	} finally {
		server.close();
	}

	const denied = await dav(() => 401);
	try {
		expect(await readAddressBook(base, at(denied.base))).toEqual([]);
	} finally {
		denied.close();
	}
});

test("merging removes duplicate addresses and keeps a known name", () => {
	expect(
		mergeEntries(
			[{name: "", address: "Ada@Example.com"}],
			[
				{name: "Ada Lovelace", address: "ada@example.com"},
				{name: "Charles", address: "charles@example.com"},
			],
		),
	).toEqual([
		{name: "Ada Lovelace", address: "Ada@Example.com"},
		{name: "Charles", address: "charles@example.com"},
	]);
});

test("address book people come after people you mail", () => {
	const now = new Date("2026-10-08T12:00:00Z");
	const mail = rankContacts(
		[
			{name: "", address: "wheatstone@example.com", date: now, sent: true},
			{
				name: "Old Friend",
				address: "old@example.com",
				date: new Date("2020-01-01T00:00:00Z"),
				sent: true,
			},
		],
		["ada@example.com"],
		now,
	);
	const all = addAddressBook(
		mail,
		[
			{name: "Zed Book", address: "zed@example.com"},
			{name: "Charles Wheatstone", address: "Wheatstone@example.com"},
			{name: "Ann Book", address: "ann@example.com"},
			{name: "Ada", address: "ada@example.com"},
			{name: "Ann Again", address: "ANN@example.com"},
		],
		["ada@example.com"],
	);
	expect(all.map((contact) => [contact.name, contact.address])).toEqual([
		["Charles Wheatstone", "wheatstone@example.com"],
		["Old Friend", "old@example.com"],
		["Ann Book", "ann@example.com"],
		["Zed Book", "zed@example.com"],
	]);
});

const message = (fields: Partial<Message>): Message => ({
	from: "Charles <charles@example.com>",
	to: "",
	cc: "",
	subject: "Engines",
	date: "",
	html: "",
	text: "",
	replyTo: "",
	messageId: "",
	references: "",
	...fields,
});

test("your addresses: the account, then saved ones, then those you've sent from", () => {
	const seen = (address: string, name = "") =>
		({name, address, date: null, sent: true, mine: true});
	expect(
		listIdentities(
			"Brian Kim <brian@gmail.example>",
			["brian@bikeshaving.example"],
			[
				seen("work@corp.example", "Brian K."),
				seen("BRIAN@gmail.example"),
				seen("old@other.example"),
				seen("work@corp.example"),
				{name: "", address: "ada@example.com", date: null, sent: true},
			],
		),
	).toEqual([
		"Brian Kim <brian@gmail.example>",
		"brian@bikeshaving.example",
		"Brian K. <work@corp.example>",
		"Brian Kim <old@other.example>",
	]);
});

test("a reply is sent from the address the email was sent to", () => {
	const mine = [
		"Brian <brian@gmail.example>",
		"Brian <brian@bikeshaving.example>",
	];
	expect(
		pickIdentity(
			message({to: "Ada <ada@example.com>", cc: "BRIAN@bikeshaving.example"}),
			mine,
		),
	).toBe("Brian <brian@bikeshaving.example>");
	expect(
		pickIdentity(
			message({
				to: "list@example.com",
				headers: [{key: "x-original-to", value: "brian@bikeshaving.example"}],
			}),
			mine,
		),
	).toBe("Brian <brian@bikeshaving.example>");
	expect(pickIdentity(message({to: "list@example.com"}), mine)).toBe(null);
});

test("Sent mail tells which addresses are yours", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-identities-"));
	try {
		const store = await FakeIMAPStore.start();
		await store.saveTo(
			"Sent",
			new TextEncoder().encode(
				"From: Brian <brian@bikeshaving.example>\r\nTo: Ada <ada@example.com>\r\nSubject: Hi\r\nDate: Wed, 30 Sep 2026 13:00:00 +0000\r\n\r\nHi.\r\n",
			),
			{seen: true},
		);
		const sightings = await store.sightings();
		expect(sightings.filter((each) => each.mine).map((each) => each.address))
			.toEqual(["brian@bikeshaving.example"]);
		expect(
			listIdentities("Brian <brian@gmail.example>", [], sightings),
		).toEqual(
			["Brian <brian@gmail.example>", "Brian <brian@bikeshaving.example>"],
		);
		await store.close();
	} finally {
		await rm(root, {recursive: true, force: true});
	}
});
