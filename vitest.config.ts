import { defineConfig } from 'vitest/config';

// Tests run the demo build (the production build sets __TT_DEMO__ to false in wrangler.jsonc); a test turns demo off
// at run time with createApp's `demo: false`.
export default defineConfig({ define: { __TT_DEMO__: 'true' } });
