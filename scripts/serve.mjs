// npm run serve: serves the game at http://localhost:8000 (and on this machine's network address, so a phone on the
// same Wi-Fi can open it too). Set PORT to use another port.
import { serveStatic } from './static-server.mjs';

const port = Number(process.env.PORT) || 8000;
try {
  await serveStatic(port);
} catch (error) {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use (an older npm run serve still running?). Stop it, or use PORT=8001 npm run serve.`);
  process.exit(1);
}
console.log(`Hollowhold is at http://localhost:${port} (Ctrl+C to stop)`);
