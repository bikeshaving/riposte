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

const ICON_WIDTH = 64;
const CHARACTER_WIDTH = 8;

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
				hideCrampedAlt(element);
			}
		} else if (NAVIGATING_ATTRIBUTES.includes(lower) && isScriptURL(value)) {
			element.removeAttribute(name);
		}
	}
}

function hideCrampedAlt(element: Element): void {
	const alt = element.getAttribute("alt");
	if (element.localName !== "img" || !alt) {
		return;
	}

	const style = element.getAttribute("style") ?? "";
	const styled = style.match(/(?:^|;)\s*width\s*:\s*([\d.]+)px/i);
	const width = parseFloat(
		element.getAttribute("width") ?? (styled ? styled[1] : ""),
	);
	if (width <= ICON_WIDTH && alt.trim().length * CHARACTER_WIDTH > width) {
		element.setAttribute("alt", "");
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
