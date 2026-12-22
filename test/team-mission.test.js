import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachmentPrompt } from '../shared/attachment-prompt.js';
import { teamMission } from '../server/modules/teams/team-mission.js';

const video = { source: 'harbor-file:00000000-0000-0000-0000-000000000001', name: 'IMG_6011.mov', path: '/private/video', mime: 'video/quicktime', size: 17222446 };
const folder = { source: 'harbor-folder:00000000-0000-0000-0000-000000000002', name: 'Resources', path: '' };
const external = { source: 'harbor-file:00000000-0000-0000-0000-000000000003', name: 'Foreign file' };
const resolve = source => [video, folder].find(row => row.source === source);
test('legacy mission derives original text and safe metadata, never latest user task', () => {
  const job = { prompt: attachmentPrompt('Original mission', [video]), attachments: [video], taskPrompt: 'Chat followup' };
  const mission = teamMission(job, resolve);
  assert.equal(mission.prompt, 'Original mission');
  assert.equal(mission.revision, 'initial');
  assert.deepEqual(mission.attachments, [{ source: video.source, name: video.name, mime: video.mime, size: video.size }]);
});
test('legacy explicit edit is preserved, and stacked generated attachments are separated from mission text', () => {
  const job = { prompt: attachmentPrompt('Original mission', [video]), attachments: [video],
    taskOverride: { prompt: attachmentPrompt(attachmentPrompt('Edited mission', [video]), [folder]), revision: 'explicit-revision' } };
  const mission = teamMission(job, resolve);
  assert.equal(mission.prompt, 'Edited mission');
  assert.equal(mission.revision, 'explicit-revision');
  assert.deepEqual(mission.attachments.map(row => row.source), [video.source, folder.source]);
  assert.equal(mission.attachments[1].folder, true);
  assert.ok(!JSON.stringify(mission).includes('/private'));
});
test('legacy migration does not enumerate attachments from foreign or ordinary text links', () => {
  const job = { prompt: attachmentPrompt('Original mission', [external]), attachments: [] };
  const mission = teamMission(job, resolve);
  assert.equal(mission.prompt, job.prompt);
  assert.deepEqual(mission.attachments, []);
});
