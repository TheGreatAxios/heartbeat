import app from './app.js';
import { config } from './config/index.js';

const PORT = parseInt(config.PORT, 10);

console.log(`❤️ Heartbeat Monitor starting...`);
console.log(`Environment: ${config.NODE_ENV}`);
console.log(`Port: ${PORT}`);

const server = Bun.serve({
  port: PORT,
  fetch: app.fetch,
});

console.log(`✅ Server running at http://localhost:${PORT}`);
console.log(`🔗 DID: did:ss:heartbeat`);
console.log(`📋 Agent Card: http://localhost:${PORT}/agent-card.json`);

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n🛑 Shutting down gracefully...');
  server.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('\n🛑 Shutting down gracefully...');
  server.stop();
  process.exit(0);
});
