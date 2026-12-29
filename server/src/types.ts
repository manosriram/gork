/** A tool a bot can call, as a JSON-schema function. */
export type Tool = { type: "function"; function: { name: string; description: string; parameters: object } };
/** One call of a tool; `arguments` is JSON. */
export type ToolCall = { id: string; name: string; arguments: string };
