import b9g from "@b9g/eslint-config";

export default [
	...b9g,
	{ignores: ["scratch/**"]},
	{rules: {"no-control-regex": "off"}},
];
