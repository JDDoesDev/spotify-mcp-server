#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { albumTools } from './albums.js';
import { playTools } from './play.js';
import { playlistTools } from './playlist.js';
import { readTools } from './read.js';

// Handle `spotify-mcp auth` subcommand
if (process.argv[2] === 'auth') {
  import('./utils.js').then(({ authorizeSpotify }) => {
    console.log('Starting Spotify authentication flow...');
    authorizeSpotify()
      .then(() => {
        console.log('Authentication completed successfully!');
        process.exit(0);
      })
      .catch((error) => {
        console.error('Authentication failed:', error);
        process.exit(1);
      });
  });
} else {
  const server = new McpServer({
    name: 'spotify-controller',
    version: '1.0.0',
  });

  [...readTools, ...playTools, ...albumTools, ...playlistTools].forEach(
    (tool) => {
      server.tool(tool.name, tool.description, tool.schema, tool.handler);
    },
  );

  async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
  }

  main().catch((error) => {
    console.error('Fatal error in main():', error);
    process.exit(1);
  });
}
