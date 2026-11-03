import {expect, test} from "@b9g/libuild/test";

import {
	authVerdict,
	claimIn,
	describeVerdict,
	formatVerdict,
	groupHeaders,
	mimeTree,
	rawText,
	routeOf,
	trustedServers,
} from "../src/trust.ts";

const headers = [
	{key: "delivered-to", value: "me@gmail.com"},
	{
		key: "received",
		value: "by 2002:a05::1 with SMTP id x; Sat, 10 Oct 2026 10:03:31 -0700 (PDT)",
	},
	{
		key: "authentication-results",
		value:
			"mx.google.com; dkim=pass header.i=@shop.example header.s=k1; spf=pass (google.com: ok) smtp.mailfrom=bounce@send.shop.example; dmarc=pass (p=NONE) header.from=shop.example",
	},
	{
		key: "received",
		value:
			"from mail.shop.example (mail.shop.example. [192.0.2.1]) by mx.google.com with ESMTPS id y; Sat, 10 Oct 2026 10:03:29 -0700 (PDT)",
	},
	{
		key: "authentication-results",
		value: "evil.example; dkim=pass header.d=bank.example; dmarc=pass",
	},
	{
		key: "received",
		value: "from MTU (unknown) by relay-1 (SG) with HTTP id z Sat, 10 Oct 2026 17:01:29.305 +0000 (UTC)",
	},
	{key: "from", value: "Shop <hello@shop.example>"},
	{key: "subject", value: "Sale"},
	{key: "list-unsubscribe", value: "<https://shop.example/u>"},
	{key: "x-mailer", value: "Engine 1.0"},
];

test("the verdict comes only from the provider's own server", () => {
	const verdict = authVerdict(
		headers,
		trustedServers("imap.gmail.com"),
		"Shop <hello@shop.example>",
	)!;
	expect(verdict.server).toBe("mx.google.com");
	expect(verdict.level).toBe("good");
	expect(formatVerdict(verdict)).toBe(
		"SPF pass · DKIM pass (shop.example, matches From) · DMARC pass",
	);
	const forged = authVerdict(
		headers.filter((header) => !header.value.startsWith("mx.google.com")),
		trustedServers("imap.gmail.com"),
		"Shop <hello@shop.example>",
	);
	expect(forged).toBe(null);
});

test("a failing or unaligned check is not called good", () => {
	const failing = authVerdict(
		[
			{
				key: "authentication-results",
				value: "mx.google.com; spf=fail smtp.mailfrom=x@evil.example; dkim=none; dmarc=fail header.from=bank.example",
			},
		],
		["google.com"],
		"Bank <alerts@bank.example>",
	)!;
	expect(failing.level).toBe("bad");
	const unaligned = authVerdict(
		[
			{
				key: "authentication-results",
				value: "mx.google.com; dkim=pass header.d=mailer.example; spf=pass",
			},
		],
		["google.com"],
		"Bank <alerts@bank.example>",
	)!;
	expect(unaligned.level).toBe("unsure");
	expect(formatVerdict(unaligned)).toBe(
		"SPF pass · DKIM pass (mailer.example, not the From domain)",
	);
});

test("a name that claims another site or a big brand loses the check", () => {
	const passing = [
		{
			key: "authentication-results",
			value: "mx.google.com; dkim=pass header.i=@outlook.com; spf=pass; dmarc=pass header.from=outlook.com",
		},
	];
	const from = "Priva t via Drive <someone@outlook.com>";
	const verdict = authVerdict(passing, ["google.com"], from)!;
	expect(verdict.level).toBe("unsure");
	expect(describeVerdict(verdict, from)).toBe(
		"The name says Drive, but this came from outlook.com: SPF pass · DKIM pass (outlook.com, matches From) · DMARC pass",
	);
	expect(claimIn("PNB pnbmail.bank.in <alerts@data.mailer.example>")).toBe(
		"pnbmail.bank.in",
	);
	expect(claimIn("PayPal Support <help@gmail.com>")).toBe("PayPal");
	expect(claimIn("Jane via Google Drive <drive-shares-dm-noreply@google.com>"))
		.toBe("");
	expect(claimIn("Amazon.co.uk <order-update@amazon.co.uk>")).toBe("");
	expect(claimIn("Apple Card <no_reply@post.applecard.apple>")).toBe("");
	expect(claimIn("Amazon Web Services <invoicing@aws.com>")).toBe("");
	expect(claimIn("Shop <hello@shop.example>")).toBe("");
	expect(claimIn("drive@example.org")).toBe("");
});

test("the route runs oldest first with the delay at each hop", () => {
	const hops = routeOf(headers);
	expect(hops.map((hop) => [hop.from, hop.by])).toEqual([
		["MTU", "relay-1"],
		["mail.shop.example", "mx.google.com"],
		["", "2002:a05::1"],
	]);
	expect(hops.map((hop) => hop.delay)).toEqual([null, 120_000 - 305, 2000]);
	expect(rawText("route", headers, undefined)).toContain("+2m");
});

test("headers are grouped and the MIME tree lists every part", () => {
	expect(groupHeaders(headers).map(([name]) => name)).toEqual([
		"People",
		"Message",
		"Authentication",
		"Delivery",
		"Lists",
		"Other",
	]);
	const source = new TextEncoder().encode(
		[
			"Content-Type: multipart/mixed; boundary=outer",
			"",
			"--outer",
			"Content-Type: multipart/alternative; boundary=\"inner\"",
			"",
			"--inner",
			"Content-Type: text/plain",
			"",
			"hello",
			"--inner",
			"Content-Type: text/html",
			"Content-Transfer-Encoding: quoted-printable",
			"",
			"<p>hello</p>",
			"--inner--",
			"--outer",
			"Content-Type: application/pdf; name=\"notes.pdf\"",
			"Content-Disposition: attachment; filename=\"notes.pdf\"",
			"Content-Transfer-Encoding: base64",
			"",
			"AAAA",
			"--outer--",
			"",
		].join("\r\n"),
	);
	expect(
		mimeTree(source).map((part) => [part.depth, part.type, part.name]),
	).toEqual(
		[
			[0, "multipart/mixed", ""],
			[1, "multipart/alternative", ""],
			[2, "text/plain", ""],
			[2, "text/html", ""],
			[1, "application/pdf", "notes.pdf"],
		],
	);
});
