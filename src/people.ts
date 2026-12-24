import type {Config} from "./config.ts";
import type {Message} from "./message.ts";
import {parseAddress, password, splitAddresses} from "./sending.ts";
import type {Sighting} from "./store.ts";
import type {Header} from "./trust.ts";

export interface Entry {
	name: string;
	address: string;
}

export interface CardDAVConfig {
	url: string;
	user: string;
	passwordCommand?: string;
	password?: string;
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
	const {imap} = config;
	const url = imap && SERVERS[imap.host.toLowerCase()];
	if (imap && url) {
		return {
			url,
			user: imap.user,
			passwordCommand: imap.passwordCommand,
			password: imap.password,
		};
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

export async function readAddressBook(
	config: Config,
	server = contactServer(config),
): Promise<Entry[]> {
	if (!server) {
		return [];
	}

	try {
		const secret = server.passwordCommand
			? await password(server.passwordCommand)
			: server.password ?? "";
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

export interface Contact {
	name: string;
	address: string;
	score: number;
	last: Date | null;
}

const DAY = 86400_000;
const HALF_LIFE = 120 * DAY;
const AUTOMATED =
	/^(no[-._]?reply|do[-._]?not[-._]?reply|notifications?|notify|mailer-daemon|postmaster|bounces?|alerts?|news(letter)?|receipts?|billing|invoices?|statements?|updates?|marketing|offers|info|support|hello|team|accounts?|security|digest|messenger|status)([+.\-_@]|$)/i;
const BULK_DOMAIN =
	/@(e\d*|em|email|emails|mail|mailer|mailing|news|newsletters?|info|alerts?|notify|notifications?|messages?|marketing|promo|updates?|comms|txn|transactional|reply|bounces?)\./i;
const LIST_CONTROL =
	/^(list[-\w]*|listserv|majordomo|[^@]*-(request|owner|subscribe|unsubscribe|off|on|join|leave)|owner-[^@]*)@/i;

export function isAutomated(address: string): boolean {
	return AUTOMATED.test(address) ||
		BULK_DOMAIN.test(address) ||
		/(^|[.@])(no[-._]?reply|bounce)/i.test(address);
}

export function isBulk(headers: string): boolean {
	return /^(list-id|list-unsubscribe):/im.test(headers) ||
		/^precedence:\s*(bulk|list|junk)/im.test(headers) ||
		/^auto-submitted:\s*auto-/im.test(headers);
}

export function rankContacts(
	sightings: Sighting[],
	me: string[],
	now = new Date(),
): Contact[] {
	const mine = new Set(me.map((address) => address.toLowerCase()));
	const byAddress = new Map<string, Contact & {sent: boolean; named: number}>();
	for (const sighting of sightings) {
		const address = sighting.address.trim().toLowerCase();
		if (
			!address.includes("@") ||
			mine.has(address) ||
			sighting.mine ||
			LIST_CONTROL.test(address) ||
			(sighting.bulk && !sighting.sent)
		) {
			continue;
		}

		const age = sighting.date
			? Math.max(0, now.getTime() - sighting.date.getTime())
			: 365 * DAY;
		const weight = (sighting.sent ? 4 : 1) * 0.5 ** (age / HALF_LIFE);
		let contact = byAddress.get(address);
		if (!contact) {
			contact = {
				name: "",
				address,
				score: 0,
				last: null,
				sent: false,
				named: -Infinity,
			};
			byAddress.set(address, contact);
		}

		contact.score += weight;
		contact.sent ||= sighting.sent;
		const time = sighting.date ? sighting.date.getTime() : 0;
		if (!contact.last || (sighting.date && sighting.date > contact.last)) {
			contact.last = sighting.date;
		}

		const name = sighting.name.trim().replace(/^"|"$/g, "");
		if (name && !name.includes("@") && time >= contact.named) {
			contact.name = name;
			contact.named = time;
		}
	}

	return [...byAddress.values()]
		.filter((contact) => contact.sent || !isAutomated(contact.address))
		.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address))
		.map(({name, address, score, last}) => ({name, address, score, last}));
}

function words(text: string): string[] {
	return text.toLowerCase().split(/[\s.\-_+@,"']+/).filter(Boolean);
}

export function matchContacts(
	contacts: Contact[],
	query: string,
	{limit = 5, skip = []}: {limit?: number; skip?: string[]} = {},
): Contact[] {
	const needle = query.trim().toLowerCase().replace(/^"/, "");
	if (!needle) {
		return [];
	}

	const skipped = new Set(skip.map((address) => address.toLowerCase()));
	const parts = needle.split(/\s+/);
	const found: Contact[] = [];
	for (const contact of contacts) {
		if (skipped.has(contact.address)) {
			continue;
		}

		const name = contact.name.toLowerCase();
		const [local, domain = ""] = contact.address.split("@");
		const pool = [
			...words(contact.name),
			...words(local),
			domain.split(".")[0],
		];
		const hit =
			contact.address.startsWith(needle) ||
			name.startsWith(needle) ||
			parts.every((part) => pool.some((word) => word.startsWith(part)));
		if (hit) {
			found.push(contact);
			if (found.length >= limit) {
				break;
			}
		}
	}

	return found;
}

export function formatContact(contact: Contact): string {
	if (!contact.name) {
		return contact.address;
	}

	const name = /[,;:<>@"()[\]\\]/.test(contact.name)
		? `"${contact.name.replace(/["\\]/g, "")}"`
		: contact.name;
	return `${name} <${contact.address}>`;
}

export function addAddressBook(
	contacts: Contact[],
	book: Entry[],
	me: string[],
): Contact[] {
	const mine = new Set(me.map((address) => address.toLowerCase()));
	const known = new Map(contacts.map((contact) => [contact.address, contact]));
	const added: Contact[] = [];
	for (const entry of book) {
		const address = entry.address.trim().toLowerCase();
		const name = entry.name.trim();
		const contact = known.get(address);
		if (contact) {
			if (!contact.name && name && !name.includes("@")) {
				contact.name = name;
			}
		} else if (address.includes("@") && !mine.has(address)) {
			const next = {
				name: name.includes("@") ? "" : name,
				address,
				score: 0,
				last: null,
			};
			known.set(address, next);
			added.push(next);
		}
	}

	added.sort((a, b) =>
		(a.name || a.address).localeCompare(b.name || b.address),
	);
	return [...contacts, ...added];
}

function displayName(entry: string): string {
	return entry.replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "").trim();
}

function format(name: string, address: string): string {
	if (!name || name.toLowerCase() === address) {
		return address;
	}

	const quoted = /[,;:<>@"()[\]\\]/.test(name)
		? `"${name.replace(/["\\]/g, "")}"`
		: name;
	return `${quoted} <${address}>`;
}

export function listIdentities(
	account: string,
	saved: string[],
	sightings: Sighting[] = [],
): string[] {
	const byAddress = new Map<string, string>();
	const add = (entry: string) => {
		const address = parseAddress(entry);
		if (address.includes("@") && !byAddress.has(address)) {
			byAddress.set(address, format(displayName(entry), address));
		}
	};

	add(account);
	saved.forEach(add);
	const counts = new Map<string, {name: string; count: number}>();
	for (const sighting of sightings) {
		if (sighting.mine) {
			const address = sighting.address.trim().toLowerCase();
			const seen = counts.get(address) ?? {name: "", count: 0};
			seen.count++;
			seen.name ||= sighting.name;
			counts.set(address, seen);
		}
	}

	const fallback = displayName(account);
	for (const [address, {name}] of [...counts].sort((a, b) =>
		b[1].count - a[1].count)) {
		add(format(name || fallback, address));
	}

	return [...byAddress.values()];
}

const DELIVERY_HEADERS = ["delivered-to", "x-original-to", "x-forwarded-to"];

export function pickIdentity(
	message: Message,
	identities: string[],
): string | null {
	const addresses = new Map(
		identities.map((entry) => [parseAddress(entry), entry]),
	);
	const headers: Header[] = message.headers ?? [];
	const named = [
		...splitAddresses([message.to, message.cc].filter(Boolean).join(", ")),
		...DELIVERY_HEADERS.flatMap((key) =>
			headers.filter((header) => header.key === key)
				.map((header) => header.value)),
	];
	for (const entry of named) {
		const found = addresses.get(parseAddress(entry));
		if (found) {
			return found;
		}
	}

	return null;
}
