import type {TermDOM} from "@b9g/termdom";

import type {InlinePart} from "./message.ts";

export function mailPolicy(remote = false): string {
	return remote
		? "default-src 'none'; img-src cid: data: http: https:"
		: "default-src 'none'; img-src cid: data:";
}

export function findPart(
	parts: InlinePart[],
	url: string,
): InlinePart | undefined {
	let id = url.slice("cid:".length);
	try {
		id = decodeURIComponent(id);
	} catch (error) {
		if (!(error instanceof URIError)) {
			throw error;
		}
	}

	return parts.find((part) => part.contentId === id) ??
		parts.find((part) => part.contentId.toLowerCase() === id.toLowerCase());
}

export function serveInline(term: TermDOM, parts: () => InlinePart[]): void {
	term.addEventListener("fetch", (event) => {
		const {url} = event.request;
		if (!/^cid:/i.test(url)) {
			return;
		}

		const part = findPart(parts(), url);
		event.respondWith(
			part
				? new Response(part.content, {headers: {"content-type": part.mimeType}})
				: Response.error(),
		);
	});
}
