import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp } from './app.factory';
import { loadConfig } from './config/config';
import { configureHostAllowlists } from './common/host-allowlist';

async function main(): Promise<void> {
  const config = loadConfig();
  configureHostAllowlists(config);
  const app = await createApp(config);
  app.enableShutdownHooks();
  if ((config.processRole ?? 'all') === 'worker') {
    // Report2 A1: the worker half. Bootstrap starts every loop timer (jobsEnabled is on for this role unless JOBS_ENABLED=false);
    // no HTTP port is opened, so the worker is never reachable from the network. The loop timers are unref'd, so one ref'd
    // keep-alive holds the process open until SIGTERM/SIGINT runs the shutdown hooks.
    await app.init();
    setInterval(() => undefined, 3_600_000);
    new Logger('main').log('Workspace worker running (PROCESS_ROLE=worker, no HTTP port)');
    return;
  }
  await app.listen(config.port, config.host);
  new Logger('main').log(`Workspace API listening on ${config.host}:${config.port} (PROCESS_ROLE=${config.processRole ?? 'all'})`);
}

main().catch((e: unknown) => {
  // Configuration errors name the setting, never its value.
  // eslint-disable-next-line no-console -- the startup failure path cannot use the logger, which is not up yet (S-6)
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
