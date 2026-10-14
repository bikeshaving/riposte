import type {Entry} from "./addressbook.ts";
import type {Sighting} from "./store.ts";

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
