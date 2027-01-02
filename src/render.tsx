import type {Children, Context} from "@b9g/crank";

import {htmlFromText, isTextOnly, type Message} from "./message.ts";
import {markdownFromHTML} from "./tomarkdown.ts";

export const QUOTE_STYLE = `
	mail-body:not(.riposte-quotes) [data-riposte-quoted] { display: none !important; }
	[data-riposte-fold] {
		display: block;
		margin: 1em 0 0;
		padding: 0;
		border: none;
		background: none;
		color: #8a8a8a;
		font: inherit;
		text-align: left;
	}
	[data-riposte-fold]::before, [data-riposte-fold]::after { content: none; }
`;

const SHOW = "··· show quoted text";
const HIDE = "··· hide quoted text";
const ATTRIBUTION = /wrote:\s*$/i;
const FORWARD = /forwarded message|begin forwarded/i;
const TRAILING = 200;
const SMALLEST = 100;
const PLAIN_START =
	/^(?:-{2,} ?Original Message ?-{2,}|_{10,})[ \t]*$|^From: .+\r?\n(?:Sent|Date): /im;

function flatText(node: Node): string {
	return (node.textContent ?? "").replace(/\s+/g, " ").trim();
}

function after(start: Element, body: Element): Node[] {
	const region: Node[] = [start];
	for (let node: Node | null = start;
		node && node !== body;
		node = node.parentNode) {
		for (let next = node.nextSibling; next; next = next.nextSibling) {
			region.push(next);
		}
	}

	return region;
}

function isQuote(node: Node): boolean {
	const element = node as Element;
	return node.nodeType === 1 &&
		(element.localName === "blockquote" ||
			element.classList.contains("gmail_quote"));
}

function isTrailing(start: Element, body: Element): boolean {
	let extra = 0;
	for (const node of after(start, body)) {
		if (node === start || isQuote(node)) {
			continue;
		}

		const element = node as Element;
		const quotes = node.nodeType === 1
			? [...element.querySelectorAll("blockquote, .gmail_quote")]
				.filter((quote) => !quote.parentElement?.closest("blockquote"))
			: [];
		extra +=
			flatText(node).length -
			quotes.reduce((sum, quote) => sum + flatText(quote).length, 0);
	}

	return extra <= TRAILING;
}

function withAttribution(quote: Element): Element {
	let before = quote.previousElementSibling;
	while (before && !flatText(before)) {
		before = before.previousElementSibling;
	}

	return before &&
		ATTRIBUTION.test(flatText(before)) &&
			flatText(before).length < 300
		? before
		: quote;
}

function textAfter(element: Element): string {
	let text = "";
	for (let next = element.nextSibling;
		next && text.length < 40;
		next = next.nextSibling) {
		text += next.textContent ?? "";
	}

	return text.trim();
}

function quoteStart(body: Element): Element | null {
	const outlookWeb = body.querySelector("#divRplyFwdMsg");
	if (outlookWeb && !FORWARD.test(flatText(outlookWeb))) {
		const rule = outlookWeb.previousElementSibling;
		return rule && rule.localName === "hr" ? rule : outlookWeb;
	}

	const outlook = [...body.querySelectorAll("div[style], hr[style]")].find(
		(divider) =>
			/border-top:[^;"]*solid/i.test(divider.getAttribute("style") ?? "") &&
		/^from:/i.test(
			divider.localName === "hr" ? textAfter(divider) : flatText(divider),
		),
	);
	if (outlook) {
		return outlook;
	}

	const candidates: Element[] = [];
	const gmail = body.querySelector(".gmail_quote");
	if (gmail) {
		const attribution = gmail.querySelector(".gmail_attr");
		if (!attribution || !FORWARD.test(flatText(attribution))) {
			candidates.push(gmail);
		}
	}

	const mozilla = body.querySelector(".moz-cite-prefix");
	if (mozilla) {
		candidates.push(mozilla);
	}

	const cited = body.querySelector("blockquote[type=cite]");
	if (cited) {
		candidates.push(withAttribution(cited));
	}

	const outer = [...body.querySelectorAll("blockquote")]
		.filter((quote) => !quote.parentElement?.closest("blockquote"));
	const last = outer.at(-1);
	if (last) {
		candidates.push(withAttribution(last));
	}

	return candidates.find((start) => isTrailing(start, body)) ?? null;
}

function textWithBreaks(element: Element): string {
	return Array.from(element.childNodes, (node) =>
		node.nodeType === 1 && (node as Element).localName === "br"
			? "\n"
			: node.textContent ?? "").join("");
}

function markdownStart(body: Element): Element | null {
	const container =
		body.querySelector(".riposte-markdown > div") ??
		(body.classList.contains("riposte-markdown")
			? body.querySelector(":scope > div")
			: null);
	if (!container) {
		return null;
	}

	let before = "";
	for (const block of Array.from(container.children)) {
		const next = block.nextElementSibling;
		const start =
			block.localName === "hr" &&
			next &&
				/^From: .+\n(?:Sent|Date): /i.test(textWithBreaks(next))
				? block
				: PLAIN_START.exec(textWithBreaks(block))?.index === 0 ? block : null;
		if (start) {
			return FORWARD.test(before.slice(-120)) ? null : start;
		}

		before += ` ${flatText(block)}`;
	}

	return null;
}

function plainStart(body: Element): Element | null {
	const markdown = markdownStart(body);
	if (markdown) {
		return markdown;
	}

	const pre = body.querySelector("pre");
	const text = pre && pre.childNodes.length === 1 ? pre.firstChild : null;
	const match = text && text.nodeType === 3
		? PLAIN_START.exec(text.textContent ?? "")
		: null;
	const before = (text?.textContent ?? "").slice(
		Math.max(0, (match?.index ?? 0) - 120),
		match?.index,
	);
	if (!pre || !text || !match || FORWARD.test(before)) {
		return null;
	}

	const rest = (text as Text).splitText(match.index);
	const span = pre.ownerDocument.createElement("span");
	pre.insertBefore(span, rest);
	span.append(rest);
	return span;
}

export function foldQuotes(document: Document | null, subject = ""): boolean {
	const body = document?.body;
	if (/^\s*fwd?:/i.test(subject)) {
		return false;
	}

	const start = body && (quoteStart(body) ?? plainStart(body));
	if (!body || !start) {
		return false;
	}

	const hidden = after(start, body).reduce(
		(sum, node) => sum + flatText(node).length,
		0,
	);
	if (hidden < SMALLEST) {
		return false;
	}

	for (const node of after(start, body)) {
		if (node.nodeType === 1) {
			(node as Element).setAttribute("data-riposte-quoted", "");
		} else if (node.nodeType === 3 && flatText(node)) {
			const span = document!.createElement("span");
			span.setAttribute("data-riposte-quoted", "");
			node.parentNode!.insertBefore(span, node);
			span.append(node);
		}
	}

	const button = document!.createElement("button");
	button.setAttribute("type", "button");
	button.setAttribute("data-riposte-fold", "");
	button.textContent = SHOW;
	start.parentNode!.insertBefore(button, start);
	return true;
}

export function toggleQuote(button: Element): void {
	const body = button.closest("mail-body");
	if (body) {
		const open = body.classList.toggle("riposte-quotes");
		button.textContent = open ? HIDE : SHOW;
	}
}

export interface SanitizeOptions {
	remote?: boolean;
}

export interface SanitizeResult {
	blocked: string[];
}

const REMOVED_ELEMENTS = new Set([
	"script",
	"iframe",
	"frame",
	"frameset",
	"object",
	"embed",
	"applet",
	"base",
	"link",
	"meta",
	"portal",
]);

const LOADING_ATTRIBUTES = [
	"src",
	"srcset",
	"background",
	"poster",
	"lowsrc",
	"dynsrc",
];

const NAVIGATING_ATTRIBUTES = ["href", "action", "formaction", "xlink:href"];

export function sanitize(
	root: ParentNode,
	options: SanitizeOptions = {},
): SanitizeResult {
	const result: SanitizeResult = {blocked: []};
	walk(root, options, result);
	return result;
}

function walk(
	root: ParentNode,
	options: SanitizeOptions,
	result: SanitizeResult,
): void {
	for (const element of Array.from(root.querySelectorAll("*"))) {
		if (REMOVED_ELEMENTS.has(element.localName)) {
			element.remove();
			continue;
		}

		scrubAttributes(element, options, result);
		if (element.localName === "style") {
			element.textContent = scrubCSS(
				element.textContent ?? "",
				options,
				result,
			);
		}

		if (element.localName === "template") {
			walk((element as HTMLTemplateElement).content, options, result);
		}

		if (element.shadowRoot) {
			walk(element.shadowRoot, options, result);
		}
	}
}

function scrubAttributes(
	element: Element,
	options: SanitizeOptions,
	result: SanitizeResult,
): void {
	const isSVG = element.namespaceURI === "http://www.w3.org/2000/svg";
	for (const {name, value} of Array.from(element.attributes)) {
		const lower = name.toLowerCase();
		if (lower.startsWith("on")) {
			element.removeAttribute(name);
		} else if (lower === "style") {
			element.setAttribute(name, scrubCSS(value, options, result));
		} else if (
			LOADING_ATTRIBUTES.includes(lower) || (isSVG && lower.endsWith("href"))
		) {
			if (!options.remote && !isEmbedded(value)) {
				result.blocked.push(value);
				element.removeAttribute(name);
			}
		} else if (NAVIGATING_ATTRIBUTES.includes(lower) && isScriptURL(value)) {
			element.removeAttribute(name);
		}
	}
}

function isEmbedded(url: string): boolean {
	return /^\s*(data|cid):/i.test(url) || url.trim() === "";
}

function isScriptURL(url: string): boolean {
	return /^\s*(javascript|vbscript):/i.test(url.replace(/[\u0000- ]/g, ""));
}

export function scrubCSS(
	css: string,
	options: SanitizeOptions,
	result: SanitizeResult,
): string {
	if (options.remote) {
		return css;
	}

	if (/\\/.test(css) && hidesLoads(css)) {
		result.blocked.push("stylesheet with escaped url()");
		return "";
	}

	if (/image-set\s*\(|(^|[^\w-])image\s*\(/i.test(css)) {
		result.blocked.push("stylesheet with image-set()");
		return "";
	}

	return css
		.replace(/@import\s[^;]*;?/gi, (rule) => {
			result.blocked.push(rule.trim());
			return "";
		})
		.replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi, (match, _quote, url: string) => {
			if (isEmbedded(url)) {
				return match;
			}

			result.blocked.push(url);
			return "none";
		});
}

function hidesLoads(css: string): boolean {
	const unescaped = css.replace(
		/\\([0-9a-f]{1,6}\s?|[^\n0-9a-f])/gi,
		(_, escape: string) => {
			const hex = escape.trim();
			return /^[0-9a-f]+$/i.test(hex)
				? String.fromCodePoint(parseInt(hex, 16) || 0xfffd)
				: escape;
		},
	);
	const pattern = /url\(|@import|image-set\(|image\(/gi;
	return (unescaped.match(pattern)?.length ?? 0) !==
		(css.match(pattern)?.length ?? 0);
}

export const MESSAGE_BASE_STYLE = `
	:where(*), :where(*)::before, :where(*)::after { box-sizing: content-box; }
	/* As the HTML spec's own stylesheet has it. */
	:where(table) { box-sizing: border-box; }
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
	img { font-size: medium; }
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

const SKIPPED = new Set(["style", "script", "title", "head", "template"]);

export function findText(root: Node, needle: string): Range[] {
	const words = needle.trim().split(/\s+/).filter(Boolean);
	if (!words.length) {
		return [];
	}

	const document = root.ownerDocument ?? (root as Document);
	const walker = document.createTreeWalker(root, 4);
	const nodes: Text[] = [];
	const starts: number[] = [];
	let text = "";
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const parent = node.parentElement;
		if (parent && SKIPPED.has(parent.localName)) {
			continue;
		}

		nodes.push(node as Text);
		starts.push(text.length);
		text += node.nodeValue ?? "";
	}

	const pattern = new RegExp(
		words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
			.join("\\s+"),
		"giu",
	);
	const ranges: Range[] = [];
	let i = 0;
	for (const match of text.matchAll(pattern)) {
		const from = match.index;
		const to = from + match[0].length;
		while (i + 1 < nodes.length && starts[i + 1] <= from) {
			i++;
		}

		let j = i;
		while (j + 1 < nodes.length && starts[j + 1] < to) {
			j++;
		}

		const range = document.createRange();
		range.setStart(nodes[i], from - starts[i]);
		range.setEnd(nodes[j], to - starts[j]);
		if (range.getClientRects().length) {
			ranges.push(range);
		}
	}

	return ranges;
}

export function lineHeight(within: Element): number {
	const probe = within.ownerDocument.createElement("div");
	probe.style.cssText =
		"position: absolute; visibility: hidden; height: 1lh; width: 1ch;";
	within.append(probe);
	const height = probe.getBoundingClientRect().height;
	probe.remove();
	return height > 0 ? height : 1;
}

export const MESSAGE_VIEW_STYLE = `
	mail-view { display: block; }
	:focus-visible { outline: none; }
`;

export interface MessageViewProps {
	mail: Document;
	onmount?(): unknown;
}

export function *MessageView(
	this: Context<MessageViewProps>,
	props: MessageViewProps,
): Generator<Children> {
	let host: HTMLElement | null = null;
	let mounted: Document | null = null;
	for (props of this) {
		const {mail, onmount} = props;
		this.after(() => {
			if (host && mail !== mounted) {
				mountMessage(host, mail);
				mounted = mail;
				onmount?.();
			}
		});
		yield (
			<mail-view ref={(el: HTMLElement) => host = el} />
		);
	}
}
