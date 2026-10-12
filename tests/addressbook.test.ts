import {createServer, type IncomingMessage} from "node:http";
import type {AddressInfo} from "node:net";

import {expect, test} from "@b9g/libuild/test";

import {
	addressBooks,
	cardDAV,
	contactServer,
	mergeEntries,
	parseVCards,
	readAddressBook,
	readCardDAV,
} from "../src/addressbook.ts";
import type {Config} from "../src/config.ts";
import {addAddressBook, rankContacts} from "../src/contacts.ts";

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
	maildir: "",
	remote: false,
	smtp: null,
	imap: {
		host: "imap.mail.me.com",
		user: "ada@icloud.com",
		passwordCommand: "echo secret",
	},
	bindings: {mailbox: {}, message: {}},
};

test("iCloud and Gmail accounts read their own contacts unless turned off", () => {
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
	expect(contactServer({...base, carddav: false})).toBe(null);
	const own = {url: "https://dav.example/", user: "ada", passwordCommand: "x"};
	expect(contactServer({...other, carddav: own})).toBe(own);
});

test("a configured CardDAV server is read, and failures give nothing", async () => {
	const server = await dav(icloudLike);
	const config = (url: string) => ({
		...base,
		imap: {...base.imap!, host: "imap.gmail.com"},
		carddav: {url, user: "ada@icloud.com", passwordCommand: "echo secret"},
	});
	try {
		expect((await readAddressBook(config(server.base))).length).toBe(2);
		expect(await readAddressBook({...base, carddav: false})).toEqual([]);
	} finally {
		server.close();
	}

	const denied = await dav(() => 401);
	try {
		expect(await readAddressBook(config(denied.base))).toEqual([]);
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
