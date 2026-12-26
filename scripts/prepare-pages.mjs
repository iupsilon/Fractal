import { cpSync, writeFileSync } from 'node:fs';

const docs = new URL('../docs/', import.meta.url);
const dist = new URL('../dist/', import.meta.url);

// GitHub Pages publishes the production build: include the documentation gallery and
// disable Jekyll processing so every generated asset is served as-is.
cpSync(docs, new URL('docs/', dist), { recursive: true });
writeFileSync(new URL('.nojekyll', dist), '');
