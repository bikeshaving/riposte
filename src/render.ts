import {htmlFromText, isTextOnly, type Message} from "./message.ts";
import {foldQuotes, QUOTE_STYLE} from "./quotes.ts";
import {sanitize, type SanitizeOptions} from "./sanitize.ts";
import {markdownFromHTML} from "./tomarkdown.ts";

export const MESSAGE_BASE_STYLE = `
	:where(*), :where(*)::before, :where(*)::after { box-sizing: content-box; }
	:where(table:not([border]), table[border="0"])
		> :where(thead, tbody, tfoot) > tr > :where(td, th) {
		border: none;
	}
	:where(mail-body) { margin: 8px; }
	:where(p, pre, figure, listing, plaintext, xmp) { margin-block: 1em; }
	:where(figure) { margin-inline: 40px; }
	:where(blockquote) {
		margin-block: 1em;
		margin-inline: 0;
		border-inline-start: 1px solid #5f5f5f;
		padding-inline-start: 1ch;
	}
	:where(h1, h2, h3, h4, h5, h6) { font-weight: bold; }
	:where(h1) { margin-block: 0.67em; font-size: 2em; }
	:where(h2) { margin-block: 0.83em; font-size: 1.5em; }
	:where(h3) { margin-block: 1em; font-size: 1.17em; }
	:where(h4) { margin-block: 1.33em; font-size: 1em; }
	:where(h5) { margin-block: 1.67em; font-size: 0.83em; }
	:where(h6) { margin-block: 2.33em; font-size: 0.67em; }
	:where(dir, dl, menu, ol, ul) { margin-block: 1em; }
	:where(dir, dl, menu, ol, ul) :where(dir, dl, menu, ol, ul) { margin-block: 0; }
	:where(dir, menu, ol, ul) { padding-inline-start: 40px; }
	:where(dd) { margin-inline-start: 40px; }
	:where(hr) { margin-block: 0.5em; }
	:where(.riposte-markdown) :where(h1, h2, h3, h4, h5, h6) {
		font-size: 1em;
		margin-block: 1em;
	}
	:where(.riposte-markdown) :where(h1) { color: #ff8700; text-decoration: underline; }
	:where(.riposte-markdown) :where(h2) { color: #ffaf00; }
	:where(.riposte-markdown) :where(h3, h4, h5, h6) { color: #ffd700; }
	:where(.riposte-markdown) :where(code) { color: #ff5f5f; }
	:where(.riposte-markdown) :where(pre code) { color: #6dc5d5; }
	:where(.riposte-markdown) :where(a) { color: #6dc5d5; text-decoration: underline; }
	:where(.riposte-markdown) :where(blockquote) { color: #8a8a8a; }
	:where(.riposte-markdown) :where(ul, ol) { padding-inline-start: 2ch; }
	:where(.riposte-markdown) :where(li)::marker { color: #d7d7af; }
	:where(.riposte-markdown) :where(hr) { border: none; border-top: 1px solid #5f5f5f; }
	:focus-visible {
		outline: none !important;
		background-color: #318798 !important;
		color: #ffffff !important;
	}
	:where(a) { color: #6dc5d5; }
	img:focus-visible { outline: 1px solid #6dc5d5 !important; }
`;

export const LIGHT_PAGE_STYLE = `
	:host { background-color: #ffffff; color: #000000; }
	:where(a) { color: #0000ee; }
`;

const TINY = 32;
const ICON_WIDTH = 64;
const CHARACTER_WIDTH = 8;
const NAME_LENGTH = 20;

const COLOR_DECLARATION =
	/(?:^|[\s;{])(?:color|background(?:-color|-image)?)\s*:\s*([^;}]*)/gi;

const NO_COLOR = /^(?:transparent|inherit|initial|unset|currentcolor|none)$/i;

function setsColor(css: string): boolean {
	return Array.from(css.matchAll(COLOR_DECLARATION)).some(([, value]) => {
		const bare = value.replace(/!important/i, "").trim();
		return bare !== "" && !NO_COLOR.test(bare);
	});
}

export function usesOwnColors(mail: Document): boolean {
	if (mail.querySelector("[bgcolor], [background], body[text], font[color]")) {
		return true;
	}

	const styles = [
		...Array.from(
			mail.querySelectorAll("style"),
			(style) => style.textContent ?? "",
		),
		...Array.from(
			mail.querySelectorAll("[style]"),
			(el) => el.getAttribute("style") ?? "",
		),
	];
	return styles.some(setsColor);
}

export interface Prepared {
	document: Document;
	blocked: string[];
}

export interface ParserWindow {
	DOMParser: typeof DOMParser;
}

export function prepare(
	window: ParserWindow,
	html: string,
	options: SanitizeOptions = {},
): Prepared {
	const document = new window.DOMParser().parseFromString(html, "text/html");
	const {blocked} = sanitize(document, options);
	return {document, blocked};
}

export function prepareMail(
	window: ParserWindow,
	message: Message,
	options: SanitizeOptions = {},
): Prepared {
	const prepared = prepare(window, message.html, options);
	foldQuotes(prepared.document, message.subject);
	return prepared;
}

export function preparePlain(
	window: ParserWindow,
	message: Message,
): Document | null {
	if (isTextOnly(message)) {
		return null;
	}

	const markdown = markdownFromHTML(
		prepare(window, message.html).document.body,
	);
	const source = markdown || message.text;
	if (!source.trim()) {
		return null;
	}

	const {document} = prepare(window, htmlFromText(source));
	if (markdown) {
		document.body.setAttribute("data-riposte-made", "");
	}

	foldQuotes(document, message.subject);
	return document;
}

export function mountMessage(host: Element, mail: Document): ShadowRoot {
	const light = usesOwnColors(mail);
	for (const style of Array.from(mail.querySelectorAll("style"))) {
		const sheet = style.sheet;
		if (sheet) {
			rewriteRules(sheet.cssRules);
			style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText)
				.join("\n");
		}
	}

	const document = host.ownerDocument;
	const base = document.createElement("style");
	base.textContent = `mail-body { display: block; }${MESSAGE_BASE_STYLE}${QUOTE_STYLE}${
		light ? LIGHT_PAGE_STYLE : ""
	}`;
	const body = document.createElement("mail-body");
	for (const {name, value} of Array.from(mail.body.attributes)) {
		body.setAttribute(name, value);
	}

	// Copied, not moved, so that the mail can be mounted again, as when a
	// folded email in a conversation is opened.
	body.append(
		...Array.from(mail.body.childNodes, (node) =>
			document.importNode(node, true),
		),
	);
	for (const image of Array.from(body.querySelectorAll("img[src]"))) {
		if (!image.closest("a[href]") && !isTiny(image)) {
			image.setAttribute("tabindex", "0");
		}
	}

	for (const image of Array.from(body.querySelectorAll("img[alt]"))) {
		fitAlt(image);
	}

	const styles = Array.from(mail.head.querySelectorAll("style"))
		.map((style) => document.importNode(style, true));
	const root = host.shadowRoot ?? host.attachShadow({mode: "open"});
	const current = Array.from(root.children)
		.filter((child) => child.localName === "style");
	const wanted = [base, ...styles];
	const unchanged =
		current.length === wanted.length &&
		current.every((style, i) => style.textContent === wanted[i].textContent);
	if (unchanged && root.lastElementChild) {
		root.lastElementChild.replaceWith(body);
	} else {
		root.replaceChildren(...wanted, body);
	}

	return root;
}

function isTiny(image: Element): boolean {
	const style = image.getAttribute("style") ?? "";
	return ["width", "height"].some((side) => {
		const styled = style.match(
			new RegExp(`(?:^|;)\\s*${side}\\s*:\\s*([\\d.]+)px`, "i"),
		);
		const size = parseFloat(
			image.getAttribute(side) ?? (styled ? styled[1] : ""),
		);
		return size <= TINY;
	});
}

function fitAlt(image: Element): void {
	const alt = (image.getAttribute("alt") ?? "").trim();
	const style = image.getAttribute("style") ?? "";
	const styled = style.match(/(?:^|;)\s*width\s*:\s*([\d.]+)px/i);
	const width = parseFloat(
		image.getAttribute("width") ?? (styled ? styled[1] : ""),
	);
	if (width <= ICON_WIDTH && alt.length * CHARACTER_WIDTH > width) {
		image.setAttribute("alt", "");
	} else if (
		alt &&
		alt.length <= NAME_LENGTH &&
		!image.closest('table[style*="fixed" i]')
	) {
		(image as HTMLElement).style.whiteSpace = "nowrap";
	}
}

function rewriteRules(rules: CSSRuleList): void {
	for (const rule of Array.from(rules)) {
		if ("selectorText" in rule) {
			const styleRule = rule as CSSStyleRule;
			styleRule.selectorText = rewriteSelector(styleRule.selectorText);
		}

		if ("cssRules" in rule) {
			rewriteRules((rule as CSSGroupingRule).cssRules);
		}
	}
}

export function rewriteSelector(selector: string): string {
	return selector.replace(
		/(^|[\s,>+~(])(html|body)(?=$|[\s,>+~.#:[),])/gi,
		(_, before: string, name: string) =>
			before + (name.toLowerCase() === "html" ? ":host" : "mail-body"),
	);
}
