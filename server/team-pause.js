import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Pause between agent turns, keeping live CLI/API conversations intact.
export async function waitForTeamResume(path, state, save, stopped) {
  const marker = join(path, 'pause.json');
  if (!existsSync(marker) || stopped()) return;
  const previous = state.status;
  state.status = 'paused'; save();
  while (existsSync(marker) && !stopped()) await delay(100);
  if (!stopped()) { state.status = previous; save(); }
}
