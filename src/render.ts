import {
	TermDOM,
	type TerminalTransport,
	transportFromProcess,
} from "@b9g/termdom";

import {sanitize, type SanitizeOptions} from "./sanitize.ts";

export const MESSAGE_BASE_STYLE = `
	:where(table:not([border]), table[border="0"])
		> :where(thead, tbody, tfoot) > tr > :where(td, th) {
		border: none;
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

export function serializeDocument(document: Document): string {
	const doctype = document.doctype;
	let prefix = "";
	if (doctype) {
		prefix = `<!DOCTYPE ${doctype.name}`;
		if (doctype.publicId) {
			prefix += ` PUBLIC "${doctype.publicId}"`;
		}

		if (doctype.systemId) {
			prefix += `${doctype.publicId ? "" : " SYSTEM"} "${doctype.systemId}"`;
		}

		prefix += ">";
	}

	return prefix + document.documentElement.outerHTML;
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

export interface FilterOptions extends SanitizeOptions {
	width: number;
	env?: Record<string, string | undefined>;
}

export function renderFilter(html: string, options: FilterOptions): string {
	const term = new TermDOM({transport: staticTransport(options)});
	try {
		const {document} = prepare(
			term.window as unknown as ParserWindow,
			html,
			options,
		);
		const base = document.createElement("style");
		base.textContent = MESSAGE_BASE_STYLE;
		document.head.prepend(base);
		return term.renderANSI(serializeDocument(document));
	} finally {
		void term.dispose();
	}
}

function staticTransport({width, env = {}}: FilterOptions): TerminalTransport {
	return transportFromProcess(
		{
			stdout: {columns: width, rows: 24, isTTY: false, write: () => true},
			env,
			on: () => undefined,
			exit: () => {
				throw new Error("exit");
			},
		},
		{sharesScreen: false},
	);
}
