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
