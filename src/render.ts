import {sanitize, type SanitizeOptions} from "./sanitize.ts";

export const MESSAGE_BASE_STYLE = `
	:where(table:not([border]), table[border="0"])
		> :where(thead, tbody, tfoot) > tr > :where(td, th) {
		border: none;
	}
	:where(blockquote) {
		border-inline-start: 1px solid #5f5f5f;
		padding-inline-start: 1ch;
	}
	:focus-visible {
		outline: none !important;
		background-color: #ffd75f !important;
		color: #000000 !important;
	}
`;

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

export function mountMessage(host: Element, mail: Document): ShadowRoot {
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
	base.textContent = `mail-body { display: block; }${MESSAGE_BASE_STYLE}`;
	const body = document.createElement("mail-body");
	for (const {name, value} of Array.from(mail.body.attributes)) {
		body.setAttribute(name, value);
	}

	body.append(
		...Array.from(mail.body.childNodes).map((node) => document.adoptNode(node)),
	);
	const styles = Array.from(mail.head.querySelectorAll("style"))
		.map((style) => document.adoptNode(style));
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
