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
}

function isHidden(element: Element): boolean {
	return element.hasAttribute("hidden") ||
		HIDDEN_STYLE.test(element.getAttribute("style") ?? "");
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
		const text = node.textContent ?? "";
		return context.pre ? text : escapeText(text.replace(/\s+/g, " "));
	}

	if (node.nodeType !== 1) {
		return "";
	}

	const element = node as Element;
	const name = element.localName;
	if (SKIPPED.has(name) || isHidden(element)) {
		return "";
	}

	const inner = () =>
		Array.from(element.childNodes, (child) => inline(child, context)).join("");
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
		return "";
	}

	const plain = href.replace(/^mailto:/i, "");
	if (label === href || label === plain || escapeText(plain) === label) {
		return `<${href}>`;
	}

	return `[${label}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
}

function paragraph(text: string): string {
	return text
		.split("\n")
		.map((line) => line.replace(/[ \t]+/g, " ").trim())
		.filter((line, i, lines) => line || (i > 0 && lines[i - 1]))
		.map(escapeLineStart)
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
		if (child.localName !== "li" || isHidden(child)) {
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
		if (SKIPPED.has(name) || isHidden(element)) {
			continue;
		}

		const heading = /^h([1-6])$/.exec(name);
		if (heading) {
			flush();
			const text = paragraph(inline(element, context)).replace(/\n/g, " ");
			if (text) {
				out.push(`${"#".repeat(Number(heading[1]))} ${text}`);
			}
		} else if (name === "ul" || name === "ol") {
			flush();
			const text = list(element, context);
			if (text) {
				out.push(text);
			}
		} else if (name === "blockquote") {
			flush();
			const text = blocks(element, context);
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
				? dataTable(element, context)
				: blocks(element, context);
			if (text) {
				out.push(text);
			}
		} else if (BLOCKS.has(name) || name === "li" || name === "body") {
			flush();
			const text = blocks(element, context);
			if (text) {
				out.push(text);
			}
		} else {
			run += inline(element, context);
		}
	}

	flush();
	return out.join("\n\n");
}

export function htmlToMarkdown(root: Node): string {
	return blocks(root, {pre: false}).replace(/\n{3,}/g, "\n\n").trim();
}
