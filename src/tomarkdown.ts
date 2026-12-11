const SKIPPED = new Set([
	"head",
	"style",
	"script",
	"title",
	"template",
	"noscript",
	"meta",
	"link",
]);

const BLOCKS = new Set([
	"address",
	"article",
	"aside",
	"center",
	"dd",
	"details",
	"div",
	"dl",
	"dt",
	"figcaption",
	"figure",
	"footer",
	"form",
	"header",
	"main",
	"nav",
	"p",
	"section",
	"summary",
	"tbody",
	"td",
	"tfoot",
	"th",
	"thead",
	"tr",
]);

const HIDDEN_STYLE =
	/(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all|max-height\s*:\s*0(px)?\s*(;|$))/i;

interface Context {
	pre: boolean;
	upper?: boolean;
	sheets: Sheets;
}

interface Sheets {
	hidden: string[];
	upper: string[];
}

function readSheets(root: Node): Sheets {
	const sheets: Sheets = {hidden: [], upper: []};
	const document = root.ownerDocument ?? (root as Document);
	for (const sheet of Array.from(document.styleSheets ?? [])) {
		let rules: CSSRuleList;
		try {
			rules = sheet.cssRules;
		} catch (error) {
			if (!(error instanceof Error)) {
				throw error;
			}

			continue;
		}

		for (const rule of Array.from(rules)) {
			const style = (rule as CSSStyleRule).style;
			const selector = (rule as CSSStyleRule).selectorText;
			if (!style || !selector) {
				continue;
			}

			if (style.display === "none" || style.visibility === "hidden") {
				sheets.hidden.push(selector);
			}

			if (style.textTransform === "uppercase") {
				sheets.upper.push(selector);
			}
		}
	}

	return sheets;
}

function matchesAny(element: Element, selectors: string[]): boolean {
	return selectors.some((selector) => {
		try {
			return element.matches(selector);
		} catch (error) {
			if (!(error instanceof Error)) {
				throw error;
			}

			return false;
		}
	});
}

const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;
const BULLETS = /^[•·◦▪▫‣⁃●○■□–—-]$/;
const UPPERCASE = /(^|;)\s*text-transform\s*:\s*uppercase/i;

function contextFor(element: Element, context: Context): Context {
	return !context.upper &&
			(UPPERCASE.test(element.getAttribute("style") ?? "") ||
				matchesAny(element, context.sheets.upper) ||
				computed(element)?.textTransform === "uppercase")
		? {...context, upper: true}
		: context;
}

function computed(element: Element): CSSStyleDeclaration | null {
	const view = element.ownerDocument.defaultView;
	return element.isConnected && view ? view.getComputedStyle(element) : null;
}

function isHidden(element: Element, context: Context): boolean {
	if (
		element.hasAttribute("hidden") ||
		HIDDEN_STYLE.test(element.getAttribute("style") ?? "") ||
		matchesAny(element, context.sheets.hidden)
	) {
		return true;
	}

	const style = computed(element);
	return !!style && (style.display === "none" || style.visibility === "hidden");
}

function escapeText(text: string): string {
	return text.replace(/([\\`*_[\]<])/g, "\\$1");
}

function escapeLineStart(line: string): string {
	return line
		.replace(/^(\s*)([#>+-])(?=\s)/, "$1\\$2")
		.replace(/^(\s*\d+)([.)])(?=\s)/, "$1\\$2");
}

function wrap(marker: string, text: string): string {
	const trimmed = text.trim();
	if (!trimmed) {
		return text;
	}

	const lead = text.slice(0, text.length - text.trimStart().length);
	const tail = text.slice(text.trimEnd().length);
	return `${lead}${marker}${trimmed}${marker}${tail}`;
}

function inline(node: Node, context: Context): string {
	if (node.nodeType === 3) {
		const raw = (node.textContent ?? "").replace(INVISIBLE, "");
		const text = context.upper ? raw.toUpperCase() : raw;
		return context.pre ? text : escapeText(text.replace(/\s+/g, " "));
	}

	if (node.nodeType !== 1) {
		return "";
	}

	const element = node as Element;
	const name = element.localName;
	if (SKIPPED.has(name) || isHidden(element, context)) {
		return "";
	}

	const within = contextFor(element, context);
	const inner = () =>
		Array.from(element.childNodes, (child) => inline(child, within)).join("");
	switch (name) {
		case "br":
			return "\n";
		case "b":
		case "strong":
			return wrap("**", inner());
		case "i":
		case "em":
			return wrap("*", inner());
		case "s":
		case "del":
		case "strike":
			return wrap("~~", inner());
		case "code":
		case "kbd":
		case "samp":
			return context.pre ? inner() : codeSpan(element.textContent ?? "");
		case "img": {
			const alt = (element.getAttribute("alt") ?? "").trim();
			return alt ? escapeText(alt) : "";
		}

		case "a":
			return link(element, inner());
		default:
			return inner();
	}
}

function codeSpan(text: string): string {
	const ticks = (text.match(/`+/g) ?? []).reduce((longest, run) =>
		Math.max(longest, run.length), 0);
	const fence = "`".repeat(ticks + 1);
	const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
	return `${fence}${pad}${text}${pad}${fence}`;
}

function link(element: Element, text: string): string {
	const href = (element.getAttribute("href") ?? "").trim();
	const label = text.trim();
	if (!href || href.startsWith("#") || /^javascript:/i.test(href)) {
		return text;
	}

	if (!label) {
		return text.replace(/\S/g, "");
	}

	const plain = href.replace(/^mailto:/i, "");
	if (label === href || label === plain || escapeText(plain) === label) {
		return `<${href}>`;
	}

	return `[${label}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
}

const SAME_LINKS =
	/\[((?:\\.|[^\]\\])*)\]\(([^()\s]+)\)([ \t]*)\[((?:\\.|[^\]\\])*)\]\(\2\)/;
const SYMBOL_LINK =
	/\[((?:\\.|[^\]\\])*)\]\(([^()\s]+)\)([ \t]*)\[([^\p{L}\p{N}\]\\\s]{1,3})\]\([^()\s]+\)/u;

function joinLinks(text: string): string {
	let joined = text;
	for (const pattern of [SAME_LINKS, SYMBOL_LINK]) {
		for (let i = 0; i < 50 && pattern.test(joined); i++) {
			joined = joined.replace(pattern, "[$1$3$4]($2)");
		}
	}

	return joined;
}

function bulletRow(row: Element): Element | null {
	const cells = Array.from(row.children).filter((cell) =>
		cell.localName === "td" || cell.localName === "th");
	return cells.length === 2 &&
			BULLETS.test((cells[0].textContent ?? "").replace(/\s+/g, ""))
		? cells[1]
		: null;
}

function paragraph(text: string): string {
	return text
		.split("\n")
		.map((line) => line.replace(/[ \t]+/g, " ").trim())
		.filter((line, i, lines) => line || (i > 0 && lines[i - 1]))
		.map(escapeLineStart)
		.map(joinLinks)
		.join("\n")
		.trim();
}

function isDataTable(table: Element): boolean {
	if (table.querySelector("table")) {
		return false;
	}

	const rows = Array.from(table.querySelectorAll("tr"));
	if (rows.length < 2) {
		return false;
	}

	const width = rows[0].children.length;
	if (width < 2 || rows.some((row) => row.children.length !== width)) {
		return false;
	}

	if (table.querySelector("th")) {
		return true;
	}

	return Array.from(table.querySelectorAll("td")).every((cell) =>
		!cell.querySelector("p, div, ul, ol, img, br, h1, h2, h3") &&
		(cell.textContent ?? "").trim().length <= 40,
	);
}

function dataTable(table: Element, context: Context): string {
	const rows = Array.from(table.querySelectorAll("tr"), (row) =>
		Array.from(row.children, (cell) =>
			paragraph(inline(cell, context))
				.replace(/\n/g, " ")
				.replace(/\|/g, "\\|"),
		));
	const [head, ...body] = rows;
	return [
		`| ${head.join(" | ")} |`,
		`| ${head.map(() => "---").join(" | ")} |`,
		...body.map((row) => `| ${row.join(" | ")} |`),
	].join("\n");
}

function list(element: Element, context: Context): string {
	const ordered = element.localName === "ol";
	let number = Number(element.getAttribute("start") ?? 1) || 1;
	const items: string[] = [];
	for (const child of Array.from(element.children)) {
		if (child.localName !== "li" || isHidden(child, context)) {
			continue;
		}

		const marker = ordered ? `${number++}. ` : "- ";
		const body = blocks(child, context) || " ";
		const indent = " ".repeat(marker.length);
		items.push(
			marker +
				body
					.split("\n")
					.map((line, i) => (i === 0 || !line ? line : indent + line))
					.join("\n"),
		);
	}

	return items.join("\n");
}

function blocks(root: Node, context: Context): string {
	const out: string[] = [];
	let run = "";
	const flush = () => {
		const text = paragraph(run);
		if (text) {
			out.push(text);
		}

		run = "";
	};

	for (const node of Array.from(root.childNodes)) {
		if (node.nodeType !== 1) {
			run += inline(node, context);
			continue;
		}

		const element = node as Element;
		const name = element.localName;
		if (SKIPPED.has(name) || isHidden(element, context)) {
			continue;
		}

		const within = contextFor(element, context);
		const item = name === "tr" ? bulletRow(element) : null;
		if (item) {
			flush();
			const text = blocks(item, within);
			if (text) {
				out.push(
					"- " +
						text.split("\n").map((line, i) => (i && line ? `  ${line}` : line))
							.join("\n"),
				);
			}

			continue;
		}

		const heading = /^h([1-6])$/.exec(name);
		if (heading) {
			flush();
			const text = paragraph(inline(element, within)).replace(/\n/g, " ");
			if (text) {
				out.push(`${"#".repeat(Number(heading[1]))} ${text}`);
			}
		} else if (name === "ul" || name === "ol") {
			flush();
			const text = list(element, within);
			if (text) {
				out.push(text);
			}
		} else if (name === "blockquote") {
			flush();
			const text = blocks(element, within);
			if (text) {
				out.push(
					text.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n"),
				);
			}
		} else if (name === "pre") {
			flush();
			const text = (element.textContent ?? "").replace(/\n$/, "");
			if (text.trim()) {
				const fence = text.includes("```") ? "~~~" : "```";
				out.push(`${fence}\n${text}\n${fence}`);
			}
		} else if (name === "hr") {
			flush();
			out.push("---");
		} else if (name === "table") {
			flush();
			const text = isDataTable(element)
				? dataTable(element, within)
				: blocks(element, within);
			if (text) {
				out.push(text);
			}
		} else if (BLOCKS.has(name) || name === "li" || name === "body") {
			flush();
			const text = blocks(element, within);
			if (text) {
				out.push(text);
			}
		} else {
			run += inline(element, within);
		}
	}

	flush();
	return out.join("\n\n");
}

// A picture and a name that link to the same place, one above the other,
// come out as the same line twice.
const TWICE = /^(\[(?:\\.|[^\]\\])*\]\([^()\s]+\))(?:\n\n\1)+$/gm;

export function markdownFromHTML(root: Node): string {
	return blocks(root, {pre: false, sheets: readSheets(root)})
		.replace(/\n{3,}/g, "\n\n")
		.replace(TWICE, "$1")
		.trim();
}
