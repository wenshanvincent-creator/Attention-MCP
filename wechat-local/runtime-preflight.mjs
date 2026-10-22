// Load only runtime/SDK dependencies; no HTTP server, queue or WeChat action.
import { createRequire } from 'node:module';
const require=createRequire('/runtime/package.json');
console.log(JSON.stringify({
  node:process.version,
  mcp:typeof require('@modelcontextprotocol/server').McpServer,
  nodeAdapter:typeof require('@modelcontextprotocol/node').toNodeHandler,
  zod:typeof require('zod').z.object,
}));
