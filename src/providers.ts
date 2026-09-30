import type {IMAPConfig} from "./imap.ts";
import type {SMTPConfig} from "./smtp.ts";

export interface Provider {
	id: "gmail" | "icloud";
	name: string;
	domains: string[];
	imap: Omit<IMAPConfig, "user" | "passwordCommand">;
	smtp: Omit<SMTPConfig, "user" | "passwordCommand">;
	appPasswordURL: string;
	steps: string[];
}

export const PROVIDERS: Provider[] = [
	{
		id: "gmail",
		name: "Gmail",
		domains: ["gmail.com", "googlemail.com"],
		imap: {host: "imap.gmail.com", port: 993, secure: true},
		smtp: {host: "smtp.gmail.com", port: 465, secure: true},
		appPasswordURL: "https://myaccount.google.com/apppasswords",
		steps: [
			"Gmail needs an app password, not your normal password.",
			"2-Step Verification has to be on for your Google account.",
			"Create one named riposte, then paste the 16 letters here.",
		],
	},
	{
		id: "icloud",
		name: "iCloud Mail",
		domains: ["icloud.com", "me.com", "mac.com"],
		imap: {host: "imap.mail.me.com", port: 993, secure: true},
		smtp: {
			host: "smtp.mail.me.com",
			port: 587,
			secure: false,
			requireTLS: true,
		},
		appPasswordURL: "https://account.apple.com/account/manage",
		steps: [
			"iCloud needs an app-specific password, not your Apple Account password.",
			"Open Sign-In and Security, then App-Specific Passwords.",
			"Create one named riposte, then paste it here.",
		],
	},
];

export function detectProvider(address: string): Provider | undefined {
	const domain = address.trim().toLowerCase().split("@")[1] ?? "";
	return PROVIDERS.find((provider) => provider.domains.includes(domain));
}

export function isAddress(address: string): boolean {
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim());
}

export function normalizeAppPassword(password: string): string {
	return password.replace(/\s+/g, "");
}
