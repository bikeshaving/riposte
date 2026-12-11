import {parseMailto} from "./links.ts";
import {type Draft, emptyDraft} from "./outgoing.ts";
import type {Header} from "./trust.ts";

export type Unsubscribe =
	{method: "post"; url: URL} |
	{method: "mail"; url: URL} |
	{method: "web"; url: URL};

function headerValues(headers: Header[], key: string): string[] {
	return headers
		.filter((header) => header.key.toLowerCase() === key)
		.map((header) => header.value);
}

function parseLinks(value: string): URL[] {
	const links: URL[] = [];
	for (const match of value.matchAll(/<([^>]*)>/g)) {
		try {
			links.push(new URL(match[1].replace(/\s+/g, "")));
		} catch (error) {
			if (!(error instanceof TypeError)) {
				throw error;
			}
		}
	}

	return links;
}

export function findUnsubscribe(headers: Header[]): Unsubscribe | null {
	const links = headerValues(headers, "list-unsubscribe").flatMap(parseLinks);
	const web = links.find((url) =>
		url.protocol === "https:" || url.protocol === "http:");
	const oneClick = headerValues(headers, "list-unsubscribe-post").some(
		(value) => /^\s*List-Unsubscribe=One-Click\s*$/i.test(value),
	);
	if (web && web.protocol === "https:" && oneClick) {
		return {method: "post", url: web};
	}

	const mail = links.find((url) => url.protocol === "mailto:" && url.pathname);
	if (mail) {
		return {method: "mail", url: mail};
	}

	return web ? {method: "web", url: web} : null;
}

export function listName(headers: Header[], from: string): string {
	const id = headerValues(headers, "list-id")[0]?.trim();
	if (id) {
		const named = id.replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "").trim();
		return named || id.replace(/^<|>$/g, "");
	}

	const name = from.replace(/\s*<[^>]*>\s*$/, "").replace(/^"|"$/g, "").trim();
	return name || from;
}

export function describeUnsubscribe(plan: Unsubscribe): string {
	if (plan.method === "post") {
		return `This asks ${plan.url.host} to take you off the list.`;
	}

	if (plan.method === "mail") {
		return `This sends an email to ${parseMailto(plan.url).to}.`;
	}

	return `This opens ${plan.url.host} in your browser.`;
}

export function unsubscribeDraft(url: URL): Draft {
	const fields = parseMailto(url);
	return {...emptyDraft(), ...fields, subject: fields.subject || "unsubscribe"};
}

export async function postUnsubscribe(
	url: URL,
	fetcher: typeof fetch = fetch,
): Promise<void> {
	const response = await fetcher(url, {
		method: "POST",
		headers: {"Content-Type": "application/x-www-form-urlencoded"},
		body: "List-Unsubscribe=One-Click",
		credentials: "omit",
		redirect: "manual",
		signal: AbortSignal.timeout(15_000),
	});
	if (response.status >= 400) {
		throw new Error(`${url.host} answered ${response.status}`);
	}
}
