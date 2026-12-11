import type {Message} from "./message.ts";
import {parseAddress, splitAddresses} from "./outgoing.ts";
import type {Sighting} from "./store.ts";
import type {Header} from "./trust.ts";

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
