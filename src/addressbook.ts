import type {Config} from "./config.ts";
import {password} from "./smtp.ts";

export interface Entry {
	name: string;
	address: string;
}

export interface CardDAVConfig {
	url: string;
	user: string;
	passwordCommand?: string;
}

const SERVERS: Record<string, string> = {
	"imap.mail.me.com": "https://contacts.icloud.com",
	"imap.gmail.com": "https://www.googleapis.com/.well-known/carddav",
};
const TIMEOUT = 20_000;

function unescapeValue(value: string): string {
	return value.replace(/\\([nN,;\\])/g, (_, char: string) =>
		char === "n" || char === "N" ? " " : char,
	);
}

export function parseVCards(text: string): Entry[] {
	const entries: Entry[] = [];
	const unfolded = text.replace(/\r?\n[ \t]/g, "");
	for (const card of unfolded.split(/^BEGIN:VCARD/im).slice(1)) {
		let formatted = "";
		let structured = "";
		const emails: string[] = [];
		for (const line of card.split(/\r?\n/)) {
			const colon = line.indexOf(":");
			if (colon < 0) {
				continue;
			}

			const property = line.slice(0, colon).split(";")[0].toUpperCase()
				.replace(/^.*\./, "");
			const value = line.slice(colon + 1);
			if (property === "FN") {
				formatted = unescapeValue(value).trim();
			} else if (property === "N") {
				structured = value.split(";").slice(0, 2).reverse()
					.map((part) => unescapeValue(part).trim()).filter(Boolean)
					.join(" ");
			} else if (property === "EMAIL") {
				const address = unescapeValue(value).trim().replace(/^mailto:/i, "");
				if (address.includes("@")) {
					emails.push(address);
				}
			}
		}

		for (const address of emails) {
			entries.push({name: formatted || structured, address});
		}
	}

	return entries;
}

function tags(xml: string, name: string): string[] {
	const pattern = new RegExp(
		`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`,
		"gi",
	);
	return [...xml.matchAll(pattern)].map((match) => match[1]);
}

function decodeXML(text: string): string {
	return text
		.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#x([\da-f]+);/gi, (_, hex: string) =>
			String.fromCodePoint(parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_, code: string) =>
			String.fromCodePoint(Number(code)))
		.replace(/&amp;/g, "&");
}

function hrefIn(xml: string, property: string): string | null {
	const [found] = tags(xml, property);
	const [href] = found ? tags(found, "href") : [];
	return href ? decodeXML(href).trim() : null;
}

export interface CardDAV {
	authorization: string;
	base: string;
}

export function cardDAV(user: string, secret: string, base: string): CardDAV {
	return {
		authorization:
			"Basic " + Buffer.from(`${user}:${secret}`).toString("base64"),
		base,
	};
}

async function request(
	client: CardDAV,
	method: string,
	url: string,
	body: string,
	depth: string,
): Promise<string> {
	const response = await fetch(url, {
		method,
		headers: {
			authorization: client.authorization,
			depth,
			"content-type": "application/xml; charset=utf-8",
		},
		body,
		signal: AbortSignal.timeout(TIMEOUT),
	});
	if (!response.ok) {
		throw new Error(`CardDAV ${method} failed: ${response.status}`);
	}

	return response.text();
}

function propfind(property: string): string {
	return `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" ` +
		`xmlns:c="urn:ietf:params:xml:ns:carddav"><d:prop>${property}</d:prop>` +
		"</d:propfind>";
}

async function lookup(
	client: CardDAV,
	url: string,
	property: string,
	inner: string,
): Promise<string> {
	const xml = await request(client, "PROPFIND", url, propfind(property), "0");
	const href = hrefIn(xml, inner);
	if (!href) {
		throw new Error(`CardDAV: no ${inner} found`);
	}

	return new URL(href, url).href;
}

export async function addressBooks(client: CardDAV): Promise<string[]> {
	const principal = await lookup(
		client,
		client.base,
		"<d:current-user-principal/>",
		"current-user-principal",
	);
	const home = await lookup(
		client,
		principal,
		"<c:addressbook-home-set/>",
		"addressbook-home-set",
	);
	const xml = await request(
		client,
		"PROPFIND",
		home,
		propfind("<d:resourcetype/>"),
		"1",
	);
	const books: string[] = [];
	for (const response of tags(xml, "response")) {
		const href = decodeXML(tags(response, "href")[0] ?? "").trim();
		const [type] = tags(response, "resourcetype");
		if (href && type && /addressbook/i.test(type)) {
			books.push(new URL(href, home).href);
		}
	}

	return books;
}

async function bookCards(client: CardDAV, book: string): Promise<string> {
	const xml = await request(
		client,
		"REPORT",
		book,
		`<?xml version="1.0"?><c:addressbook-query xmlns:d="DAV:" ` +
			`xmlns:c="urn:ietf:params:xml:ns:carddav"><d:prop>` +
			"<c:address-data/></d:prop>" +
			'<c:filter test="anyof"><c:prop-filter name="EMAIL"/></c:filter>' +
			"</c:addressbook-query>",
		"1",
	);
	return tags(xml, "address-data").map(decodeXML).join("\n");
}

export async function readCardDAV(client: CardDAV): Promise<Entry[]> {
	const entries: Entry[] = [];
	for (const book of await addressBooks(client)) {
		entries.push(...parseVCards(await bookCards(client, book)));
	}

	return entries;
}

export function contactServer(config: Config): CardDAVConfig | null {
	const {carddav, imap} = config;
	if (carddav === false) {
		return null;
	}

	if (carddav) {
		return carddav;
	}

	const url = imap && SERVERS[imap.host.toLowerCase()];
	if (imap && url) {
		return {url, user: imap.user, passwordCommand: imap.passwordCommand};
	}

	return null;
}

export function mergeEntries(...lists: Entry[][]): Entry[] {
	const byAddress = new Map<string, Entry>();
	for (const entry of lists.flat()) {
		const address = entry.address.trim();
		const key = address.toLowerCase();
		const known = byAddress.get(key);
		if (!known) {
			byAddress.set(key, {name: entry.name.trim(), address});
		} else if (!known.name && entry.name.trim()) {
			known.name = entry.name.trim();
		}
	}

	return [...byAddress.values()];
}

export async function readAddressBook(config: Config): Promise<Entry[]> {
	const server = contactServer(config);
	if (!server) {
		return [];
	}

	try {
		const secret = server.passwordCommand
			? await password(server.passwordCommand)
			: "";
		if (!secret) {
			return [];
		}

		return mergeEntries(
			await readCardDAV(cardDAV(server.user, secret, server.url)),
		);
	} catch (error) {
		return [];
	}
}
