import { extract } from './extract.js';
import { render } from './render.js';

globalThis.farmerBrowserStudio = {extract, render};
await import('../static/studio.js');
