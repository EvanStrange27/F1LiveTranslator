import {translate as openai} from './openai-translation.mjs';
import {translateCustom} from './custom-translation.mjs';
export const translate=options=>options.provider?translateCustom(options):openai(options);
