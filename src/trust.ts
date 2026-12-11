import {DOMAIN, siteFromHost} from "./links.ts";

export interface Header {
	key: string;
	value: string;
}

export interface DKIMResult {
	result: string;
	domain: string;
	aligned: boolean;
}

export interface Verdict {
	server: string;
	spf: string;
	dkim: DKIMResult[];
	dmarc: string;
	level: "good" | "bad" | "unsure";
	claim: string;
}

const GOOGLE = ["google", "googlegroups", "withgoogle", "youtube"];
const APPLE = ["apple", "itunes"];
const MICROSOFT = [
	"microsoft",
	"microsoftonline",
	"microsoftemail",
	"microsoftstore",
	"microsoftrewards",
	"office",
	"office365",
	"skype",
	"xbox",
	"sharepoint",
	"sharepointonline",
	"onedrive",
	"onmicrosoft",
	"azure",
	"bing",
];
const META = ["facebook", "facebookmail", "instagram", "whatsapp", "meta"];
const AMAZON = [
	"amazon",
	"amazonaws",
	"amazonses",
	"amazonpay",
	"amazonbusiness",
	"aws",
	"audible",
	"primevideo",
];

const BRANDS: Array<[RegExp, string[]]> = [
	[/\b(?:google|gmail|youtube)\b|(?<=\bvia )drive\s*$/i, GOOGLE],
	[
		/\bapple\s+(?:inc|id|support|store|music|tv|pay|card|care|cash|billing|security|services?|team|account|customer|one|arcade|books|podcasts|wallet|receipts?|invoices?|verification|notifications?)\b|^\W*apple\W*$|\b(?:icloud|itunes)\b/i,
		APPLE,
	],
	[/\b(?:microsoft|office ?365|onedrive|sharepoint)\b/i, MICROSOFT],
	[
		/\bpaypal\b/i,
		["paypal", "paypal-communications", "paypal-community", "paypalobjects"],
	],
	[/\bamazon\b/i, AMAZON],
	[/\bnetflix\b/i, ["netflix"]],
	[/\bdocusign\b/i, ["docusign"]],
	[/\bdropbox\b/i, ["dropbox", "dropboxmail", "hellosign"]],
	[/\b(?:facebook|instagram|whatsapp)\b/i, META],
	[/\blinkedin\b/i, ["linkedin"]],
	[/\bcoinbase\b/i, ["coinbase"]],
	[/\bbinance\b/i, ["binance"]],
	[/\bfedex\b/i, ["fedex"]],
	[
		/\bdhl\b/i,
		["dhl", "dhlparcel", "dhlecs", "dhl-news", "dpdhl", "deutschepost"],
	],
	[/\busps\b/i, ["usps"]],
	[/\bUPS\b/, ["ups", "upsemail", "upscapital", "theupsstore"]],
	[/\bIRS\b/, ["irs"]],
	[
		/\badobe\b/i,
		["adobe", "adobesystems", "adobesign", "echosign", "adobelogin"],
	],
	[/\byahoo\b/i, ["yahoo", "yahooinc", "yahoo-inc", "yahoonews"]],
	[/\bwells\s*fargo\b/i, ["wellsfargo", "wellsfargoadvisors"]],
	[/\bbank of america\b/i, ["bankofamerica", "bofa"]],
	[/\bamerican express\b/i, ["americanexpress", "aexp", "amex"]],
	[
		/\bchase\s+(?:bank(?:ing)?|card|credit|online|alerts?|security|support|fraud|customer|service|team)\b/i,
		["chase", "jpmchase", "jpmorgan", "jpmorganchase"],
	],
	[
		/\bnorton\s+(?:security|antivirus|360|lifelock|support|team|subscription|renewal|billing|protection)\b|\blifelock\b/i,
		["norton", "nortonlifelock", "lifelock", "gendigital", "symantec"],
	],
	[/\bmcafee\b/i, ["mcafee", "mcafeemail"]],
];

const LOOKALIKES: Record<string, string> = Object.fromEntries(
	Object.entries({
		а: "a",
		е: "e",
		о: "o",
		р: "p",
		с: "c",
		х: "x",
		у: "y",
		і: "i",
		ј: "j",
		ѕ: "s",
		ԁ: "d",
		һ: "h",
		ӏ: "l",
		ο: "o",
		ν: "v",
		α: "a",
		ε: "e",
		ι: "i",
		κ: "k",
		ρ: "p",
		τ: "t",
		υ: "u",
		А: "A",
		В: "B",
		Е: "E",
		К: "K",
		М: "M",
		Н: "H",
		О: "O",
		Р: "P",
		С: "C",
		Т: "T",
		Х: "X",
		І: "I",
		Α: "A",
		Β: "B",
		Ε: "E",
		Ο: "O",
		Ρ: "P",
		Τ: "T",
	}),
);

const JOINED_WORDS = [
	"account",
	"alert",
	"auth",
	"billing",
	"center",
	"centre",
	"confirm",
	"customer",
	"gift",
	"help",
	"login",
	"logon",
	"notice",
	"online",
	"password",
	"payment",
	"recovery",
	"refund",
	"secure",
	"security",
	"service",
	"signin",
	"support",
	"team",
	"update",
	"verif",
	"wallet",
];

const CHEAP_TLDS = new Set([
	"top",
	"xyz",
	"shop",
	"click",
	"icu",
	"tk",
	"ml",
	"ga",
	"cf",
	"gq",
	"buzz",
	"cyou",
	"cfd",
	"sbs",
	"online",
	"site",
	"store",
	"vip",
	"work",
	"support",
]);

const COMMON_TLDS = new Set([
	"com",
	"net",
	"org",
	"edu",
	"gov",
	"info",
	"biz",
	"io",
	"co",
	"app",
	"dev",
	"ai",
	"me",
	"us",
	"uk",
	"de",
	"fr",
	"in",
	"jp",
	"cn",
	"ru",
	"br",
	"au",
	"ca",
	"es",
	"it",
	"nl",
	"se",
	"ch",
	"pl",
	"eu",
	...CHEAP_TLDS,
]);

const NOT_TLDS = new Set(["js", "ts", "py", "rb", "rs", "cs", "sh", "md"]);

const LIST_HOSTS = new Set([
	"googlegroups.com",
	"groups.io",
	"freelists.org",
	"simplelists.com",
	"groups.outlook.com",
]);

const ADDRESS = /[^\s<>"'(),;:@]+@((?:[a-z0-9-]+\.)+[a-z]{2,24})/gi;
const VIA_LIST = /^\s*\S+\s+via\s+\S/i;

function displayName(from: string): string {
	const angle = from.indexOf("<");
	return angle < 0 ? "" : from.slice(0, angle).replace(/"/g, "").trim();
}

function variants(text: string): string[] {
	const folded = [...text].map((char) => LOOKALIKES[char] ?? char).join("");
	const zeros = folded.replace(/0/g, "o");
	return [
		...new Set([folded, zeros.replace(/1/g, "l"), zeros.replace(/1/g, "i")]),
	];
}

function lastLabel(domain: string): string {
	return domain.slice(domain.lastIndexOf(".") + 1);
}

function ownsLabel(site: string, labels: string[]): boolean {
	return (
		(labels.includes(site.split(".")[0]) && !CHEAP_TLDS.has(lastLabel(site))) ||
		labels.includes(lastLabel(site))
	);
}

function joinsName(label: string, words: string[]): boolean {
	const [brand, ...rest] = words;
	if (!brand || brand.length < 5) {
		return false;
	}

	let joined = brand;
	for (const word of rest) {
		joined += word;
		if (!label.startsWith(joined)) {
			return false;
		}

		if (joined === label) {
			const extra = label.slice(brand.length);
			return !JOINED_WORDS.some((word) => extra.includes(word));
		}
	}

	return false;
}

function isClaimedDomain(domain: string, site: string): boolean {
	const tld = lastLabel(domain);
	const labels = domain.split(".");
	if (
		NOT_TLDS.has(tld) ||
		!(COMMON_TLDS.has(tld) || (tld.length === 2 && labels.at(-2)!.length > 2))
	) {
		return false;
	}

	const claimed = siteFromHost(domain);
	const sameName =
		claimed.split(".")[0] === site.split(".")[0] &&
		!CHEAP_TLDS.has(lastLabel(site));
	return claimed !== site && !sameName;
}

export function claimIn(from: string): string {
	const name = displayName(from).normalize("NFKC").replace(/\p{Cf}/gu, "");
	const site = siteFromHost(addressDomain(from));
	const addresses = [...name.matchAll(ADDRESS)];
	const other = addresses.find(
		(each) => siteFromHost(each[1].toLowerCase()) !== site,
	);
	if (other && !(LIST_HOSTS.has(site) && VIA_LIST.test(name))) {
		return other[0];
	}

	const bare = name.replace(ADDRESS, " ");
	const named = [...bare.matchAll(DOMAIN)]
		.map((match) => match[0].toLowerCase())
		.find((domain) => isClaimedDomain(domain, site));
	if (named) {
		return named;
	}

	for (const text of variants(bare)) {
		for (const [pattern, labels] of BRANDS) {
			const match = pattern.exec(text);
			if (!match || ownsLabel(site, labels)) {
				continue;
			}

			const words = text.slice(match.index).toLowerCase().match(/[a-z0-9]+/g);
			if (!joinsName(site.split(".")[0], words ?? [])) {
				return bare.slice(match.index, match.index + match[0].length);
			}
		}
	}

	return "";
}

const PROVIDERS: Record<string, string[]> = {
	"imap.gmail.com": ["google.com"],
	"imap.mail.me.com": ["icloud.com", "apple.com"],
};

export function trustedServers(imapHost?: string | null): string[] | null {
	return imapHost ? PROVIDERS[imapHost.toLowerCase()] ?? null : null;
}

function addressDomain(address: string): string {
	const match = address.match(/<([^>]+)>/);
	const bare = (match ? match[1] : address).trim();
	return bare.slice(bare.lastIndexOf("@") + 1).toLowerCase();
}

function serverName(value: string): string {
	return value.split(";")[0].trim().split(/\s+/)[0].toLowerCase();
}

function isTrusted(
	server: string,
	trusted: string[] | null,
	first: string,
): boolean {
	if (!trusted) {
		return server === first;
	}

	return trusted.some((domain) =>
		server === domain || server.endsWith(`.${domain}`),
	);
}

export function authVerdict(
	headers: Header[],
	trusted: string[] | null,
	from: string,
): Verdict | null {
	const results = headers.filter((header) =>
		header.key === "authentication-results",
	);
	if (!results.length) {
		return null;
	}

	const first = serverName(results[0].value);
	const kept = results.filter((header) =>
		isTrusted(serverName(header.value), trusted, first),
	);
	if (!kept.length) {
		return null;
	}

	const fromSite = siteFromHost(addressDomain(from));
	let spf = "";
	let dmarc = "";
	const dkim: DKIMResult[] = [];
	for (const header of kept) {
		for (const part of header.value.split(";").slice(1)) {
			const method = part.trim().match(/^(spf|dkim|dmarc)\s*=\s*([\w-]+)/i);
			if (!method) {
				continue;
			}

			const name = method[1].toLowerCase();
			const result = method[2].toLowerCase();
			if (name === "spf" && !spf) {
				spf = result;
			} else if (name === "dmarc" && !dmarc) {
				dmarc = result;
			} else if (name === "dkim") {
				const signer = part.match(/header\.(?:d=|i=@?)([^\s;]+)/i);
				const domain = signer
					? signer[1].replace(/^.*@/, "").toLowerCase()
					: "";
				dkim.push({
					result,
					domain,
					aligned: !!domain && siteFromHost(domain) === fromSite,
				});
			}
		}
	}

	const alignedPass = dkim.some((each) =>
		each.result === "pass" && each.aligned,
	);
	const claim = claimIn(from);
	const level =
		dmarc === "fail" ||
			(spf === "fail" && !dkim.some((each) => each.result === "pass"))
			? "bad"
			: !claim && (dmarc === "pass" || (alignedPass && spf !== "fail"))
		? "good"
		: "unsure";
	return {server: serverName(kept[0].value), spf, dkim, dmarc, level, claim};
}

export function formatVerdict(verdict: Verdict): string {
	const parts: string[] = [];
	if (verdict.spf) {
		parts.push(`SPF ${verdict.spf}`);
	}

	const shown = verdict.dkim.find((each) => each.aligned) ?? verdict.dkim[0];
	if (shown) {
		const note = shown.domain
			? ` (${shown.domain}${shown.aligned ? ", matches From" : ", not the From domain"})`
			: "";
		parts.push(`DKIM ${shown.result}${note}`);
	}

	if (verdict.dmarc) {
		parts.push(`DMARC ${verdict.dmarc}`);
	}

	return parts.join(" · ");
}

export function verdictMark(verdict: Verdict): string {
	return verdict.level === "good" ? "✓" : verdict.level === "bad" ? "✗" : "?";
}

export function describeVerdict(verdict: Verdict, from: string): string {
	const domain = addressDomain(from);
	const found = verdict.level === "bad"
		? `This email failed ${verdict.server}'s checks for ${domain}`
		: verdict.claim
		? `The name says ${verdict.claim}, but this came from ${domain}`
		: verdict.level === "good"
		? `${verdict.server} checked that this came from ${domain}`
		: `${verdict.server} couldn't confirm this came from ${domain}`;
	const details = formatVerdict(verdict);
	return details ? `${found}: ${details}` : found;
}

export interface Hop {
	from: string;
	by: string;
	date: Date | null;
	delay: number | null;
}

const DATE =
	/(?:\w{3},\s*)?\d{1,2}\s+\w{3}\s+\d{4}\s+[\d:.]+(?:\s+[+-]\d{4})?|\d{4}-\d{2}-\d{2}[ T][\d:.]+(?:\s*[+-]\d{4})?/;

function parseDate(text: string): Date | null {
	const cleaned = text
		.replace(/\([^)]*\)/g, " ")
		.replace(/(\d{2}:\d{2}:\d{2})\.(\d{1,3})\d*/, "$1.$2")
		.replace(/\s+[A-Z]{2,5}\s*$/, "")
		.trim();
	const iso = cleaned.replace(
		/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?) ([+-]\d{2})(\d{2})$/,
		"$1T$2$3:$4",
	);
	const date = new Date(iso);
	return Number.isNaN(date.getTime()) ? null : date;
}

export function parseRoute(headers: Header[]): Hop[] {
	const hops = headers
		.filter((header) => header.key === "received")
		.reverse()
		.map((header) => {
			const value = header.value.replace(/\s+/g, " ");
			const semicolon = value.lastIndexOf(";");
			const dated = value.match(DATE);
			const stamp = semicolon >= 0
				? parseDate(value.slice(semicolon + 1))
				: dated ? parseDate(dated[0]) : null;
			const from = value.match(/\bfrom\s+(\S+)(?:\s+\(([^)]*)\))?/i);
			const by = value.match(/\bby\s+(\S+)/i);
			return {
				from: from ? from[1] : "",
				by: by ? by[1] : "",
				date: stamp,
				delay: null as number | null,
			};
		});
	for (let i = 1; i < hops.length; i++) {
		const [before, after] = [hops[i - 1].date, hops[i].date];
		hops[i].delay = before && after
			? Math.max(0, after.getTime() - before.getTime())
			: null;
	}

	return hops;
}

export function formatDelay(ms: number): string {
	if (ms < 1000) {
		return "<1s";
	}

	const seconds = Math.round(ms / 1000);
	if (seconds < 120) {
		return `${seconds}s`;
	}

	const minutes = Math.round(seconds / 60);
	return minutes < 120 ? `${minutes}m` : `${Math.round(minutes / 60)}h`;
}

export interface Part {
	depth: number;
	type: string;
	name: string;
	encoding: string;
	size: number;
}

function splitHead(text: string): [string, string] {
	const match = text.match(/\r?\n\r?\n/);
	return match
		? [text.slice(0, match.index), text.slice(match.index! + match[0].length)]
		: [text, ""];
}

function parseHeaders(head: string): Map<string, string> {
	const headers = new Map<string, string>();
	for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
		const colon = line.indexOf(":");
		if (colon > 0) {
			const key = line.slice(0, colon).trim().toLowerCase();
			if (!headers.has(key)) {
				headers.set(key, line.slice(colon + 1).trim());
			}
		}
	}

	return headers;
}

function parameter(value: string, name: string): string {
	const match = value.match(
		new RegExp(`(?:^|;)\\s*${name}\\*?=\\s*(?:"([^"]*)"|([^;\\s]*))`, "i"),
	);
	return match ? (match[1] ?? match[2] ?? "").replace(/^utf-8''/i, "") : "";
}

export function mimeTree(source: Uint8Array): Part[] {
	const parts: Part[] = [];
	const walk = (text: string, depth: number) => {
		const [head, body] = splitHead(text);
		const headers = parseHeaders(head);
		const contentType = headers.get("content-type") ?? "text/plain";
		const type = contentType.split(";")[0].trim().toLowerCase();
		const disposition = headers.get("content-disposition") ?? "";
		parts.push({
			depth,
			type,
			name:
				parameter(disposition, "filename") || parameter(contentType, "name"),
			encoding: (headers.get("content-transfer-encoding") ?? "").toLowerCase(),
			size: body.length,
		});
		const boundary = parameter(contentType, "boundary");
		if (type.startsWith("multipart/") && boundary && depth < 20) {
			const marker = `--${boundary}`;
			const sections = body.split(marker).slice(1);
			for (const section of sections) {
				if (section.startsWith("--")) {
					break;
				}

				walk(section.replace(/^[ \t]*\r?\n/, ""), depth + 1);
			}
		} else if (type === "message/rfc822" && depth < 20) {
			walk(body, depth + 1);
		}
	};

	walk(new TextDecoder("latin1").decode(source), 0);
	return parts;
}

const GROUPS: Array<[string, RegExp]> = [
	["People", /^(from|to|cc|bcc|reply-to|sender|return-path|delivered-to)$/],
	[
		"Message",
		/^(subject|date|message-id|in-reply-to|references|mime-version)$/,
	],
	[
		"Authentication",
		/^(authentication-results|arc-.*|dkim-signature|received-spf|x-google-dkim-signature)$/,
	],
	["Delivery", /^(received|x-received)$/],
	["Lists", /^(list-.*|precedence|feedback-id)$/],
];

export function groupHeaders(headers: Header[]): Array<[string, Header[]]> {
	const groups = new Map<string, Header[]>(
		[...GROUPS.map(([name]) => name), "Other"].map((name) => [name, []]),
	);
	for (const header of headers) {
		const group = GROUPS.find(([, pattern]) => pattern.test(header.key));
		groups.get(group ? group[0] : "Other")!.push(header);
	}

	return [...groups].filter(([, list]) => list.length > 0);
}

export type RawView = "headers" | "route" | "mime" | "source";

export const RAW_TITLES: Record<RawView, string> = {
	headers: "Headers",
	route: "Delivery route",
	mime: "Parts",
	source: "Source",
};

const SOURCE_LIMIT = 2_000_000;

function headerName(key: string): string {
	return key.replace(/(^|-)([a-z])/g, (_, dash: string, letter: string) =>
		dash + letter.toUpperCase());
}

function formatBinarySize(bytes: number): string {
	return bytes < 1024
		? `${bytes} B`
		: bytes < 1024 * 1024
		? `${Math.round(bytes / 1024)} KB`
		: `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function rawText(
	view: RawView,
	headers: Header[],
	source: Uint8Array | undefined,
): string {
	if (view === "headers") {
		return groupHeaders(headers).map(([name, list]) => `${name}\n${
			list.map((header) => `  ${headerName(header.key)}: ${header.value}`)
				.join("\n")
		}`,
		)
			.join("\n\n");
	}

	if (view === "route") {
		const hops = parseRoute(headers);
		if (!hops.length) {
			return "This message has no Received headers.";
		}

		return hops
			.map((hop, i) => {
				const when = hop.date
					? hop.date.toISOString().replace("T", " ").slice(0, 19)
					: "unknown time";
				const delay = hop.delay === null ? "" : `  +${formatDelay(hop.delay)}`;
				const from = hop.from ? `from ${hop.from} ` : "";
				return `${i + 1}. ${from}by ${hop.by || "?"}\n   ${when} UTC${delay}`;
			})
			.join("\n");
	}

	if (!source) {
		return "riposte doesn't have this message's source.";
	}

	if (view === "mime") {
		return mimeTree(source)
			.map((part) =>
				`${"  ".repeat(part.depth)}${part.type}${part.name ? `  ${part.name}` : ""}  ${
					formatBinarySize(part.size)
				}${part.encoding ? `  ${part.encoding}` : ""}`,
			)
			.join("\n");
	}

	const text = new TextDecoder("utf-8").decode(
		source.subarray(0, SOURCE_LIMIT),
	);
	return source.length > SOURCE_LIMIT
		? `${text}\n\n(${formatBinarySize(source.length - SOURCE_LIMIT)} more not shown)`
		: text;
}
