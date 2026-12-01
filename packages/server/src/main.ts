import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_NAME } from '@trofeus/shared';
import { buildApp, lanAddresses } from './app';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
/** Reads `--name value` or `--name=value` from the command line. */
function arg(name: string): string | undefined {
  const i = process.argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i < 0) return undefined;
  const a = process.argv[i]!;
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : process.argv[i + 1];
}

const port = Number(arg('port') ?? process.env.TROFEUS_PORT ?? 4777);
// The phone panel needs the LAN interface. Off by default: pnpm start:lan (or TROFEUS_LAN=1) turns it on.
const lan = process.env.TROFEUS_LAN === '1' || process.argv.includes('--lan');
const host = lan ? '0.0.0.0' : '127.0.0.1';

const app = await buildApp({
  packsDir: process.env.TROFEUS_PACKS ?? join(root, 'packs'),
  dataDir: arg('data') ?? process.env.TROFEUS_DATA ?? join(root, 'data'),
  apps: {
    hub: join(root, 'apps/desktop/dist'),
    overlay: join(root, 'apps/overlay/dist'),
    panel: join(root, 'apps/mobile-panel/dist'),
    site: join(root, 'apps/site/dist'),
  },
  network: { lan, port },
  detector: {
    dir: join(root, 'detector'),
    packsDir: process.env.TROFEUS_PACKS ?? join(root, 'packs'),
    serverUrl: `http://127.0.0.1:${port}`,
  },
  logger: process.env.TROFEUS_LOG === '1',
});

await app.listen({ port, host });

const { packErrors, panelToken, service } = app.trofeus;
const lanIp = lanAddresses()[0];

console.log(`\n${APP_NAME} rodando`);
console.log(`  Packs carregados: ${service.listGames().length}`);
for (const e of packErrors) console.log(`  ⚠ pack ${e.dir}: ${e.message}`);
console.log(`  Hub (perfil e álbuns):                  http://127.0.0.1:${port}/hub/`);
console.log(`  Overlay (OBS Browser Source 1920×1080): http://127.0.0.1:${port}/overlay/`);
console.log(`  Painel neste PC:                        http://127.0.0.1:${port}/panel/`);
if (lan && lanIp)
  console.log(`  Painel no celular:                      http://${lanIp}:${port}/panel/?token=${panelToken}`);
else console.log(`  Painel no celular: desligado (rode pnpm start:lan para liberar na rede local)`);
console.log('');
