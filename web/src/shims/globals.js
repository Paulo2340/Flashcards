// Globais do Node que os módulos compartilhados esperam encontrar.
import { Buffer } from 'buffer';

export { Buffer };
export const process = globalThis.process || { env: {}, cwd: () => '/', platform: 'browser' };
