declare module "hoodiecrow-imap" {
	const hoodiecrow: (options: object) => any;
	export default hoodiecrow;
}

declare module "hoodiecrow-imap/lib/*" {
	const part: unknown;
	export default part;
}
