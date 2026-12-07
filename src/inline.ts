import type {TermDOM} from "@b9g/termdom";

import type {InlinePart} from "./message.ts";

/**
 * What a cell counts for in an email's CSS pixels. Email is laid out for
 * about 16 px text, where a character is about 8 px wide, so a 600 px column
 * holds 75 characters whatever font size the terminal is set to. The
 * terminal's own cell size would make a column narrower as the font grows.
 */
export const MAIL_CELL = {width: 8, height: 16};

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
