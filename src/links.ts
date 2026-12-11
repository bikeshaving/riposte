import {spawn} from "node:child_process";
import {domainToUnicode} from "node:url";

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
