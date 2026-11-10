import type {TermDOM} from "@b9g/termdom";

import type {InlinePart} from "./message.ts";

export const MAIL_POLICY =
	"default-src 'none'; img-src cid: data: http: https:";

export interface MailLoads {
	parts: InlinePart[];
	remote: boolean;
	onblocked?(url: string): unknown;
	onloaded?(url: string): unknown;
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

export function serveMail(term: TermDOM, current: () => MailLoads): void {
	term.addEventListener("fetch", (event) => {
		const {url} = event.request;
		const loads = current();
		if (/^cid:/i.test(url)) {
			const part = findPart(loads.parts, url);
			event.respondWith(
				part
					? new Response(part.content, {
						headers: {"content-type": part.mimeType},
					})
					: Response.error(),
			);
		} else if (!loads.remote) {
			loads.onblocked?.(url);
			event.respondWith(Response.error());
		} else {
			loads.onloaded?.(url);
		}
	});
}
