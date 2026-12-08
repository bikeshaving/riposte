// A fixture imported with {type: "file"} is the path of the file.
declare module "*.csv" {
	const path: string;
	export default path;
}

declare module "*.eml" {
	const path: string;
	export default path;
}

declare module "*.html" {
	const path: string;
	export default path;
}

declare module "*.png" {
	const path: string;
	export default path;
}

declare module "*.txt" {
	const path: string;
	export default path;
}
