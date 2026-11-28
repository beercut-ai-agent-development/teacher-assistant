// The kafedra theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in kafedra.settings.json and the generated kafedra.settings.ts;
// change them with `astryx experimental theme editor set kafedra ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {kafedraSettings} from './kafedra.settings';

export const kafedraTheme = defineTheme({
  extends: kafedraSettings,
  name: 'kafedra',
});
