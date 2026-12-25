import { ui } from '../../app/i18n.js';
import { bindTeamCommands as bindCommands } from '../../../../../common/team-command-input.js';

export const bindTeamCommands = textarea => bindCommands(textarea,{translate:ui});
