import {spawn} from "node:child_process";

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
