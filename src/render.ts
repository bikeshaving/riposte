import {
	TermDOM,
	type TerminalTransport,
	transportFromProcess,
} from "@b9g/termdom";

import {sanitize, type SanitizeOptions} from "./sanitize.ts";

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

export function shadowHTML(document: Document): string {
	for (const style of Array.from(document.querySelectorAll("style"))) {
		const sheet = style.sheet;
		if (sheet) {
			rewriteRules(sheet.cssRules);
			style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText)
				.join("\n");
		}
	}

	const body = document.body;
	const attributes = Array.from(body.attributes, ({name, value}) =>
		` ${name}="${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`,
	).join("");
	const headStyles = Array.from(
		document.head.querySelectorAll("style"),
		(style) => style.outerHTML,
	).join("");
	return (
		"<style>mail-body { display: block; }</style>" +
		headStyles +
		`<mail-body${attributes}>${body.innerHTML}</mail-body>`
	);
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
