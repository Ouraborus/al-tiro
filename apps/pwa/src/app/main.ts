import { bootstrap } from './bootstrap';
import { esMX } from '../i18n/es-MX';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');

bootstrap(root, esMX);
