import {spawn} from "node:child_process";
import {domainToUnicode} from "node:url";

import {type Draft, emptyDraft} from "./sending.ts";
import type {Header} from "./trust.ts";

export type LinkDecision =
	{action: "open"; url: URL} |
	{action: "mailto"; url: URL} |
	{action: "refuse"; reason: string};

export function decideLink(href: string): LinkDecision {
	let url: URL;
	try {
		url = new URL(href);
	} catch (error) {
		if (!(error instanceof TypeError)) {
			throw error;
		}

		return {action: "refuse", reason: `Not a full address: ${href}`};
	}

	if (url.protocol === "http:" || url.protocol === "https:") {
		return {action: "open", url};
	}

	if (url.protocol === "mailto:") {
		return {action: "mailto", url};
	}

	return {
		action: "refuse",
		reason: `Riposte does not open ${url.protocol} links`,
	};
}

export interface MailtoFields {
	to: string;
	cc: string;
	subject: string;
	body: string;
}

export function parseMailto(url: URL): MailtoFields {
	const params = url.searchParams;
	return {
		to: [decodeURIComponent(url.pathname), params.get("to") ?? ""]
			.filter(Boolean)
			.join(", "),
		cc: params.get("cc") ?? "",
		subject: params.get("subject") ?? "",
		body: params.get("body") ?? "",
	};
}

export function openExternal(url: URL): void {
	const [command, args] = process.platform === "darwin"
		? ["open", [url.href]]
		: process.platform === "win32"
			? ["rundll32", ["url.dll,FileProtocolHandler", url.href]]
			: ["xdg-open", [url.href]];
	const child = spawn(command, args, {detached: true, stdio: "ignore"});
	child.on("error", () => undefined);
	child.unref();
}

/**
 * Where Gmail's web app shows an email's conversation, signed in as `user`.
 * Gmail's IMAP gives the thread's ID in decimal; its web app writes it in
 * hex. An email without one is found by its Message-ID.
 */
export function gmailURLFromMessage(
	user: string,
	message: {threadId?: string; messageId?: string},
): URL | null {
	const url = new URL("https://mail.google.com/mail/");
	url.searchParams.set("authuser", user);
	if (message.threadId && /^\d+$/.test(message.threadId)) {
		url.hash = `all/${BigInt(message.threadId).toString(16)}`;
		return url;
	}

	const id = message.messageId?.trim().replace(/^<|>$/g, "");
	if (id) {
		url.hash = `search/rfc822msgid:${encodeURIComponent(id)}`;
		return url;
	}

	return null;
}

export interface LinkReport {
	shown: string;
	warnings: string[];
}

const REDIRECT_PARAMS = [
	"url",
	"u",
	"q",
	"target",
	"redirect",
	"redirect_url",
	"redirect_uri",
	"dest",
	"destination",
	"link",
];
export const DOMAIN = /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}\b/gi;
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);

export function unwrapRedirect(url: URL): URL | null {
	let current = url;
	let found: URL | null = null;
	for (let hops = 0; hops < 3; hops++) {
		const next = REDIRECT_PARAMS.map((name) => current.searchParams.get(name))
			.find((value) => value && /^https?:\/\//i.test(value));
		if (!next) {
			break;
		}

		try {
			current = new URL(next);
			found = current;
		} catch (error) {
			if (!(error instanceof TypeError)) {
				throw error;
			}

			break;
		}
	}

	return found;
}

export function siteFromHost(host: string): string {
	const labels = host.toLowerCase().replace(/\.$/, "").split(".");
	const keep =
		labels.length > 2 &&
			labels.at(-1)!.length === 2 &&
			SECOND_LEVEL.has(labels.at(-2)!)
			? 3
			: 2;
	return labels.slice(-keep).join(".");
}

export function describeLink(href: string, text = ""): LinkReport {
	let url: URL;
	try {
		url = new URL(href);
	} catch (error) {
		if (!(error instanceof TypeError)) {
			throw error;
		}

		return {shown: href, warnings: []};
	}

	if (url.protocol !== "http:" && url.protocol !== "https:") {
		return {shown: url.href, warnings: []};
	}

	const destination = unwrapRedirect(url);
	const final = destination ?? url;
	const shown = destination
		? `${destination.href}  (through ${url.host})`
		: url.href;
	const warnings: string[] = [];
	for (const host of new Set([url.hostname, final.hostname])) {
		if (host.split(".").some((label) => label.startsWith("xn--"))) {
			warnings.push(`${host} is written ${domainToUnicode(host)}`);
		}
	}

	const named = [...text.matchAll(DOMAIN)]
		.map((match) => match[0].toLowerCase())
		.filter((domain) => !text.includes(`@${domain}`));
	const site = siteFromHost(final.hostname);
	if (named.length && !named.some((domain) => siteFromHost(domain) === site)) {
		warnings.push(`The text says ${named[0]}, but the link goes to ${site}`);
	}

	return {shown, warnings};
}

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
