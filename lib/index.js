/**
 * dsh-buddy (Host half)
 *
 * Lightweight host entry point so Cordis Loader mounts the bundle.
 * Client capabilities execute on the browser half (lib/client.js).
 */
export function apply(ctx) {
	ctx.inject(["systemPrompt"], (promptCtx) => {
		promptCtx.systemPrompt.section({
			name: "mcp-search-guidance",
			order: 2005,
			text: `Web Search & Browsing Guidelines:
The built-in web search tool has been replaced by MCP search tools (AnySearch, Jina, Tavily). When you need to search the web, fetch external pages, or conduct online research:
- For general web searches: use \`mcp__anysearch__search\` or \`mcp__anysearch__batch_search\`, \`mcp__tavily__tavily_search\`, or \`mcp__jina__search_web\` / \`mcp__jina__search_web_deep\`.
- For reading / extracting webpage content: use \`mcp__jina__read_url\` or \`mcp__anysearch__extract\` or \`mcp__tavily__tavily_extract\`.
- For academic research: use \`mcp__jina__search_arxiv\` or \`mcp__jina__search_ssrn\`.
Always cite your sources with Markdown links [title](url).`
		});
	});
}
