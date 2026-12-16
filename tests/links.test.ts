import {createServer} from "node:http";

import {expect, test} from "@b9g/libuild/test";

import {readFixture} from "../src/demo.ts";
import {
	decideLink,
	describeLink,
	describeUnsubscribe,
	findUnsubscribe,
	gmailURLFromMessage,
	listName,
	parseMailto,
	postUnsubscribe,
	unsubscribeDraft,
} from "../src/links.ts";
import {readMessage} from "../src/message.ts";

const header = (key: string, value: string) => ({key, value});

test("one-click unsubscribing posts to the https link", async () => {
	const message = await readMessage(
		await readFixture("eml/stalwart-newsletter.eml"),
	);
	const plan = findUnsubscribe(message.headers!)!;
	expect(plan.method).toBe("post");
	expect(plan.url.href).toBe(
		"https://news.example.com/unsubscribe?uid=48213&h=6f1c0a",
	);
	expect(describeUnsubscribe(plan)).toBe(
		"This asks news.example.com to take you off the list.",
	);
});

test("without one-click, an email is sent, and a web page is the last resort", async () => {
	const message = await readMessage(await readFixture("eml/dovecot-014.eml"));
	const plan = findUnsubscribe(message.headers!)!;
	expect(plan.method).toBe("mail");
	expect(describeUnsubscribe(plan)).toBe(
		"This sends an email to shapelib-request@lists.example.org.",
	);
	expect(listName(message.headers!, message.from)).toBe("Shapelib Development");
	const draft = unsubscribeDraft(plan.url);
	expect([draft.to, draft.subject]).toEqual([
		"shapelib-request@lists.example.org",
		"unsubscribe",
	]);

	const web = findUnsubscribe([
		header("list-unsubscribe", "<https://example.com/u?id=1>"),
	])!;
	expect([web.method, describeUnsubscribe(web)]).toEqual([
		"web",
		"This opens example.com in your browser.",
	]);
});

test("one-click needs https, and links can be folded across lines", () => {
	const plain = findUnsubscribe([
		header("list-unsubscribe", "<http://example.com/u>"),
		header("list-unsubscribe-post", "List-Unsubscribe=One-Click"),
	])!;
	expect(plain.method).toBe("web");
	const folded = findUnsubscribe([
		header("list-unsubscribe", "<https://example.com/\r\n u?id=1>"),
		header("list-unsubscribe-post", "List-Unsubscribe=One-Click"),
	])!;
	expect(folded.url.href).toBe("https://example.com/u?id=1");
	expect(findUnsubscribe([header("list-unsubscribe", "<nonsense>")])).toBe(
		null,
	);
	expect(findUnsubscribe([])).toBe(null);
});

test("the list is named by List-Id, or else by the sender", () => {
	expect(listName([header("list-id", "<news.example.com>")], "")).toBe(
		"news.example.com",
	);
	expect(listName([], "\"Brass Tacks\" <news@example.com>")).toBe(
		"Brass Tacks",
	);
});

test("the one-click request carries nothing but the one-click body", async () => {
	const seen: Array<{
		method?: string;
		type?: string;
		cookie?: string;
		body: string;
	}> = [];
	let status = 200;
	const server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk: Buffer) => body += chunk);
		request.on("end", () => {
			seen.push({
				method: request.method,
				type: request.headers["content-type"],
				cookie: request.headers.cookie,
				body,
			});
			response.writeHead(status).end();
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const {port} = server.address() as {port: number};
	const url = new URL(`http://127.0.0.1:${port}/u?id=1`);
	try {
		await postUnsubscribe(url);
		expect(seen).toEqual([
			{
				method: "POST",
				type: "application/x-www-form-urlencoded",
				cookie: undefined,
				body: "List-Unsubscribe=One-Click",
			},
		]);
		status = 404;
		await expect(postUnsubscribe(url)).rejects.toThrow(
			`127.0.0.1:${port} answered 404`,
		);
	} finally {
		server.close();
	}
});

test("web links open and mail links compose", () => {
	expect(decideLink("https://example.com/a").action).toBe("open");
	expect(decideLink("http://example.com").action).toBe("open");
	expect(decideLink("mailto:ada@example.com").action).toBe("mailto");
});

test("other schemes and partial addresses are refused", () => {
	for (const href of [
		"file:///etc/passwd",
		"javascript:alert(1)",
		"slack://open",
		"ms-settings:privacy",
		"/relative/path",
		"example.com",
	]) {
		expect(decideLink(href).action).toBe("refuse");
	}
});

test("lookalike domains show their punycode form", () => {
	const decision = decideLink("https://pаypal.com/login");
	expect(decision.action).toBe("open");
	expect(decision.action === "open" && decision.url.host).toBe(
		"xn--pypal-4ve.com",
	);
});

test("mailto fields become a draft", () => {
	const url = new URL(
		"mailto:ada@example.com?cc=grace@example.com&subject=Hi%20there&body=Hello%0Aworld",
	);
	expect(parseMailto(url)).toEqual({
		to: "ada@example.com",
		cc: "grace@example.com",
		subject: "Hi there",
		body: "Hello\nworld",
	});
});

test("a link shows where it really goes and warns about mismatches", () => {
	expect(
		describeLink(
			"https://www.google.com/url?q=https://evil.example/login&sa=D",
			"paypal.com",
		),
	).toEqual({
		shown: "https://evil.example/login  (through www.google.com)",
		warnings: ["The text says paypal.com, but the link goes to evil.example"],
	});
	expect(describeLink("https://xn--pple-43d.com/", "Apple").warnings).toEqual([
		"xn--pple-43d.com is written аpple.com",
	]);
	expect(
		describeLink(
			"https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.com%2Fa",
			"https://example.com/a",
		),
	).toEqual({
		shown: "https://example.com/a  (through nam12.safelinks.protection.outlook.com)",
		warnings: [],
	});
	expect(describeLink("https://mail.example.co.uk/x", "example.co.uk").warnings)
		.toEqual([]);
	expect(
		describeLink("https://shop.example/", "Shop now").warnings,
	).toEqual([]);
	expect(describeLink("https://evil.example/", "Write support@paypal.com"))
		.toEqual({shown: "https://evil.example/", warnings: []});
});

test("Gmail's web app opens a conversation by its thread, in hex", () => {
	expect(
		gmailURLFromMessage("ada@gmail.com", {
			threadId: "1784129366233548163",
			messageId: "<a@example.com>",
		})?.href,
	).toBe(
		"https://mail.google.com/mail/?authuser=ada%40gmail.com#all/18c28034b3b18583",
	);
	expect(
		gmailURLFromMessage("ada@gmail.com", {
			messageId: "<a+b@example.com>",
		})?.href,
	).toBe(
		"https://mail.google.com/mail/?authuser=ada%40gmail.com#search/rfc822msgid:a%2Bb%40example.com",
	);
	expect(gmailURLFromMessage("ada@gmail.com", {threadId: ""})).toBe(null);
});
